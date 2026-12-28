import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { bedrockReplyFrames } from "./fixtures/bedrock-frames.ts";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import type { HttpRequest } from "@smithy/types";
import { HttpsProxyAgent } from "https-proxy-agent";
import { afterEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { stream } from "../src/api/bedrock/converse-stream.ts";
import { createModels } from "../src/model-registry.ts";
import { amazonBedrockProvider } from "../src/providers/amazon-bedrock.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

type Selection = "request" | "option" | "saved" | "custom" | "ambient" | "ambient-overrides" | "direct";
type Profile = "missing" | "incomplete" | "static" | "role" | "web";

async function request(example: {
	selection: Selection;
	profile: Profile;
	proxy?: "gateway" | "regional";
	refused?: boolean;
	bearer?: string;
	ambientBearer?: boolean;
	ambientStatic?: boolean;
}) {
	const directory = await mkdtemp(join(tmpdir(), "tome-bedrock-profile-"));
	try {
		const config = join(directory, "config"),
			credentials = join(directory, "credentials"),
			token = join(directory, "web-token");
		await writeFile(credentials, "");
		await writeFile(token, "profile-web-token");
		await writeFile(
			config,
			example.profile === "missing"
				? ""
				: `[profile selected]\nregion=us-east-1\n${example.profile === "static" ? "aws_access_key_id=profile-access\naws_secret_access_key=profile-secret\n" : example.profile === "incomplete" ? "aws_access_key_id=incomplete-access\n" : `role_arn=arn:aws:iam::123456789012:role/selected\nrole_session_name=profile-session\n${example.profile === "role" ? "source_profile=base\n" : `web_identity_token_file=${token}\n`}`}\n[profile base]\naws_access_key_id=base-access\naws_secret_access_key=base-secret\n`,
		);
		for (const name of Object.keys(process.env))
			if (name.startsWith("AWS_") || /^(?:https?|all|no)_proxy$/i.test(name)) vi.stubEnv(name, undefined);
		for (const [name, value] of Object.entries({
			AWS_REGION: "us-east-1",
			AWS_MAX_ATTEMPTS: "1",
			AWS_EC2_METADATA_DISABLED: "true",
			AWS_CONFIG_FILE: config,
			AWS_SHARED_CREDENTIALS_FILE: credentials,
			AWS_BEDROCK_FORCE_HTTP1: "1",
			AWS_PROFILE: example.selection.startsWith("ambient") ? "selected" : "ambient-profile",
			AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/role",
			...(example.ambientBearer && { AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer" }),
			...(example.ambientStatic && { AWS_ACCESS_KEY_ID: "ambient-access", AWS_SECRET_ACCESS_KEY: "ambient-secret" }),
		}))
			vi.stubEnv(name, value);
		vi.spyOn(http, "request").mockImplementation(() => {
			throw new Error("Unexpected native HTTP request");
		});
		vi.spyOn(https, "request").mockImplementation(() => {
			throw new Error("Unexpected native HTTPS request");
		});
		const calls: { request: HttpRequest; handler: NodeHttpHandler }[] = [],
			original = NodeHttpHandler.prototype.handle;
		vi.spyOn(NodeHttpHandler.prototype, "handle").mockImplementation(async function (this: NodeHttpHandler, input) {
			await expect(original.call(this, input, { abortSignal: AbortSignal.abort() })).rejects.toMatchObject({
				name: "AbortError",
			});
			calls.push({ request: input, handler: this });
			if (input.hostname === "metadata.invalid")
				return {
					response: {
						statusCode: 200,
						headers: {},
						body: Readable.from([
							JSON.stringify({
								AccessKeyId: "ambient-metadata-access",
								SecretAccessKey: "ambient-metadata-secret",
								Token: "ambient-metadata-session",
								Expiration: new Date(Date.now() + 3_600_000).toISOString(),
							}),
						]),
					},
				};
			if (input.hostname.startsWith("sts.")) {
				if (example.refused)
					return {
						response: {
							statusCode: 403,
							headers: {},
							body: Readable.from([
								"<ErrorResponse><Error><Code>AccessDenied</Code><Message>Synthetic profile refusal</Message></Error><RequestId>fixture</RequestId></ErrorResponse>",
							]),
						},
					};
				const action = new URLSearchParams(String(input.body)).get("Action");
				return {
					response: {
						statusCode: 200,
						headers: {},
						body: Readable.from([
							`<${action}Response xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><${action}Result><Credentials><AccessKeyId>profile-role-access</AccessKeyId><SecretAccessKey>profile-role-secret</SecretAccessKey><SessionToken>profile-role-session</SessionToken><Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration></Credentials><AssumedRoleUser><Arn>arn:aws:sts::123456789012:assumed-role/selected/session</Arn><AssumedRoleId>selected:session</AssumedRoleId></AssumedRoleUser></${action}Result><ResponseMetadata><RequestId>fixture</RequestId></ResponseMetadata></${action}Response>`,
						]),
					},
				};
			}
			if (input.hostname.startsWith("bedrock-runtime.") || input.hostname === "gateway.invalid")
				return {
					response: {
						statusCode: 200,
						headers: { "content-type": "application/vnd.amazon.eventstream" },
						body: Readable.from(bedrockReplyFrames()),
					},
				};
			throw new Error("Unexpected SDK destination");
		});
		const store = new InMemoryCredentialStore(),
			provider = amazonBedrockProvider();
		if (example.selection === "saved")
			await store.modify(provider.id, async () => ({ type: "api_key", env: { AWS_PROFILE: "selected" } }));
		const models = createModels({
			credentials: store,
			...(example.selection === "custom" && {
				authContext: {
					env: async (name: string) => (name === "AWS_PROFILE" ? "selected" : undefined),
					fileExists: async () => false,
				},
			}),
		});
		models.setProvider(provider);
		const base = provider.getModels()[0];
		if (!base) throw new Error("The Bedrock catalog must contain a model");
		const complete =
			example.selection === "direct"
				? (
						selected: typeof base,
						context: Parameters<typeof models.completeSimple>[1],
						options: Parameters<typeof models.completeSimple>[2],
					) => stream(selected, normalizeContext(context), { ...options, profile: "selected" }).result()
				: example.selection === "option"
					? models.complete.bind(models)
					: models.completeSimple.bind(models);
		const result = await complete(
			{ ...base, id: "fixture-model", ...(example.proxy === "gateway" && { baseUrl: "https://gateway.invalid" }) },
			{ messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
			{
				maxRetries: 0,
				...(example.selection === "option" && { profile: "selected" }),
				...(example.bearer && { apiKey: example.bearer }),
				...(example.selection === "request" || example.selection === "ambient-overrides" || example.proxy
					? {
							env: {
								...(example.selection === "request" && { AWS_PROFILE: "selected" }),
								...(example.selection === "ambient-overrides" && { AWS_REGION: "us-east-1" }),
								...(example.proxy && {
									HTTPS_PROXY: "http://127.0.0.1:3128",
									NO_PROXY: example.proxy === "regional" ? "unrelated.invalid" : "",
								}),
							},
						}
					: {}),
			},
		);
		return { result, calls };
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

test.each(
	(["request", "saved", "custom", "direct", "option"] as const).flatMap((selection) =>
		(["missing", "incomplete"] as const).map((profile) => ({ selection, profile })),
	),
)("a $selection $profile profile cannot fall through to ambient metadata", async (example) => {
	const { result, calls } = await request(example);
	expect(result.stopReason).toBe("error");
	expect(calls).toEqual([]);
});

test.each(["saved", "option"] as const)(
	"a %s profile remains selected ahead of an ambient bearer",
	async (selection) => {
		const { result, calls } = await request({ selection, profile: "static", ambientBearer: true });
		expect(result.stopReason).toBe("stop");
		expect(new Headers(calls[0]?.request.headers).get("authorization")).toContain("Credential=profile-access/");
	},
);

test.each(["ambient", "ambient-overrides"] as const)(
	"ordinary $selection profile resolution retains the SDK ambient fallback",
	async (selection) => {
		const { result, calls } = await request({ selection, profile: "missing" });
		expect(result.stopReason).toBe("stop");
		expect(calls[0]?.request.hostname).toBe("metadata.invalid");
		expect(new Headers(calls[1]?.request.headers).get("authorization")).toContain(
			"Credential=ambient-metadata-access/",
		);
	},
);

test("an ordinary ambient profile keeps its precedence over ambient static keys", async () => {
	const { result, calls } = await request({ selection: "ambient", profile: "static", ambientStatic: true });
	expect(result.stopReason).toBe("stop");
	expect(calls).toHaveLength(1);
	expect(new Headers(calls[0]?.request.headers).get("authorization")).toContain("Credential=profile-access/");
});

test.each(["static", "role", "web"] as const)(
	"the selected profile retains SDK %s credential handling",
	async (profile) => {
		const { result, calls } = await request({ selection: "request", profile });
		expect(result.stopReason).toBe("stop");
		expect(calls.some(({ request }) => request.hostname === "metadata.invalid")).toBe(false);
		const service = calls.at(-1)?.request;
		expect(new Headers(service?.headers).get("authorization")).toContain(
			`Credential=${profile === "static" ? "profile-access" : "profile-role-access"}/`,
		);
		if (profile !== "static") {
			const body = new URLSearchParams(String(calls[0]?.request.body));
			expect(body.get("RoleArn")).toBe("arn:aws:iam::123456789012:role/selected");
			expect(body.get("RoleSessionName")).toBe("profile-session");
			if (profile === "web") expect(body.get("WebIdentityToken")).toBe("profile-web-token");
			else expect(new Headers(calls[0]?.request.headers).get("authorization")).toContain("Credential=base-access/");
		}
	},
);

test("a rejected profile role lookup never tries an unrelated ambient source", async () => {
	const { result, calls } = await request({ selection: "request", profile: "role", refused: true });
	expect(result.stopReason).toBe("error");
	expect(calls).toHaveLength(1);
	expect(calls[0]?.request.hostname).toMatch(/^sts\./);
});

test.each(["gateway", "regional"] as const)(
	"strict profile role lookup shares the selected $proxy proxy handler",
	async (proxy) => {
		const { result, calls } = await request({ selection: "request", profile: "role", proxy });
		expect(result.stopReason).toBe("stop");
		expect(calls).toHaveLength(2);
		expect(calls[0]?.handler).toBe(calls[1]?.handler);
		expect(calls[0]?.handler.httpHandlerConfigs().httpsAgent).toBeInstanceOf(HttpsProxyAgent);
	},
);

test("an explicit bearer still wins over a missing request profile", async () => {
	const { result, calls } = await request({ selection: "request", profile: "missing", bearer: "explicit-bearer" });
	expect(result.stopReason).toBe("stop");
	expect(calls).toHaveLength(1);
	expect(new Headers(calls[0]?.request.headers).get("authorization")).toBe("Bearer explicit-bearer");
});
