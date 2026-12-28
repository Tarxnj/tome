import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { bedrockReplyFrames } from "./fixtures/bedrock-frames.ts";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import type { HttpRequest } from "@smithy/types";
import { HttpsProxyAgent } from "https-proxy-agent";
import { afterEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { bedrockClient } from "../src/api/bedrock/client.ts";
import { createModels } from "../src/model-registry.ts";
import { amazonBedrockProvider } from "../src/providers/amazon-bedrock.ts";
import type { ProviderEnv } from "../src/types.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

async function fixture(
	run: (state: {
		scope: ProviderEnv;
		files: { web: string; metadata: string; missing: string };
		requests: { request: HttpRequest; handler: NodeHttpHandler }[];
		observations: unknown[];
		deny: { metadata: boolean; sts: boolean };
		complete: (options?: {
			env?: ProviderEnv;
			gateway?: boolean;
		}) => ReturnType<ReturnType<typeof createModels>["completeSimple"]>;
	}) => Promise<void>,
) {
	const directory = await mkdtemp(join(tmpdir(), "tome-bedrock-roles-"));
	try {
		const files = {
			web: join(directory, "web-token"),
			metadata: join(directory, "metadata-token"),
			missing: join(directory, "missing"),
		};
		await writeFile(files.web, "scoped-web-token");
		await writeFile(files.metadata, "scoped-file-token");
		for (const name of Object.keys(process.env))
			if (name.startsWith("AWS_") || /^(?:https?|all|no)_proxy$/i.test(name)) vi.stubEnv(name, undefined);
		for (const [name, value] of Object.entries({
			AWS_REGION: "us-east-1",
			AWS_MAX_ATTEMPTS: "1",
			AWS_EC2_METADATA_DISABLED: "true",
			AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
			AWS_PROFILE: "ambient-profile",
			AWS_ACCESS_KEY_ID: "ambient-access",
			AWS_SECRET_ACCESS_KEY: "ambient-secret",
			AWS_SESSION_TOKEN: "ambient-session",
			AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/ambient-role",
			AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://ambient.invalid/role",
			AWS_CONTAINER_AUTHORIZATION_TOKEN: "ambient-token",
			AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: files.missing,
			AWS_WEB_IDENTITY_TOKEN_FILE: files.missing,
			AWS_ROLE_ARN: "arn:aws:iam::999999999999:role/ambient",
			AWS_ROLE_SESSION_NAME: "ambient-role-session",
			AWS_CONFIG_FILE: files.missing,
			AWS_SHARED_CREDENTIALS_FILE: files.missing,
		}))
			vi.stubEnv(name, value);
		const requests: { request: HttpRequest; handler: NodeHttpHandler }[] = [];
		const deny = { metadata: false, sts: false };
		const initialize = NodeHttpHandler.prototype.handle;
		vi.spyOn(NodeHttpHandler.prototype, "handle").mockImplementation(async function (this: NodeHttpHandler, request) {
			await expect(initialize.call(this, request, { abortSignal: AbortSignal.abort() })).rejects.toMatchObject({
				name: "AbortError",
			});
			requests.push({ request, handler: this });
			if (deny.metadata && (request.hostname === "metadata.invalid" || request.hostname === "169.254.170.2"))
				return {
					response: {
						statusCode: 403,
						headers: {},
						body: Readable.from(['{"Code":"AccessDenied","Message":"Synthetic metadata refusal"}']),
					},
				};
			if (deny.sts && request.hostname.startsWith("sts."))
				return {
					response: {
						statusCode: 403,
						headers: {},
						body: Readable.from([
							"<ErrorResponse><Error><Code>AccessDenied</Code><Message>Synthetic STS refusal</Message></Error><RequestId>synthetic-request</RequestId></ErrorResponse>",
						]),
					},
				};
			if (request.hostname === "metadata.invalid" || request.hostname === "169.254.170.2")
				return {
					response: {
						statusCode: 200,
						headers: {},
						body: Readable.from([
							JSON.stringify({
								AccessKeyId: "role-access",
								SecretAccessKey: "role-secret",
								Token: "role-session",
								Expiration: new Date(Date.now() + 3_600_000).toISOString(),
							}),
						]),
					},
				};
			if (request.hostname.startsWith("sts."))
				return {
					response: {
						statusCode: 200,
						headers: {},
						body: Readable.from([
							`<AssumeRoleWithWebIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>role-access</AccessKeyId><SecretAccessKey>role-secret</SecretAccessKey><SessionToken>role-session</SessionToken><Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration></Credentials><AssumedRoleUser><Arn>arn:aws:sts::123456789012:assumed-role/scoped/session</Arn><AssumedRoleId>scoped:session</AssumedRoleId></AssumedRoleUser></AssumeRoleWithWebIdentityResult><ResponseMetadata><RequestId>synthetic-request</RequestId></ResponseMetadata></AssumeRoleWithWebIdentityResponse>`,
						]),
					},
				};
			if (request.hostname.startsWith("bedrock-runtime.") || request.hostname === "gateway.invalid")
				return {
					response: {
						statusCode: 200,
						headers: { "content-type": "application/vnd.amazon.eventstream" },
						body: Readable.from(bedrockReplyFrames()),
					},
				};
			throw new Error("Unexpected SDK destination");
		});
		const scope: ProviderEnv = {},
			observations: unknown[] = [],
			store = new InMemoryCredentialStore();
		await store.modify("amazon-bedrock", async () => ({
			type: "api_key",
			env: {
				AWS_BEARER_TOKEN_BEDROCK: "saved-bearer",
				AWS_ACCESS_KEY_ID: "saved-access",
				AWS_SECRET_ACCESS_KEY: "saved-secret",
				AWS_SESSION_TOKEN: "saved-session",
				AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://saved.invalid/role",
				AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: files.missing,
				AWS_WEB_IDENTITY_TOKEN_FILE: files.missing,
				AWS_ROLE_ARN: "arn:aws:iam::888888888888:role/saved",
				AWS_ROLE_SESSION_NAME: "saved-role-session",
			},
		}));
		const provider = amazonBedrockProvider(),
			models = createModels({
				credentials: store,
				authContext: { env: async (name) => scope[name], fileExists: async () => false },
			});
		models.setProvider(provider);
		const base = provider.getModels()[0];
		if (!base) throw new Error("The Bedrock catalog must contain a model");
		const complete = (options: { env?: ProviderEnv; gateway?: boolean } = {}) =>
			models.completeSimple(
				{ ...base, id: "fixture-model", ...(options.gateway && { baseUrl: "https://gateway.invalid" }) },
				{ messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
				{
					maxRetries: 0,
					env: { AWS_BEDROCK_FORCE_HTTP1: "1", ...options.env },
					onPayload: (value) => {
						observations.push(value);
					},
					onResponse: (value) => {
						observations.push(value);
					},
				},
			);
		await run({ scope, files, requests, observations, deny, complete });
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

function signed(requests: { request: HttpRequest }[]) {
	const request = requests.find(
		({ request }) => request.hostname.startsWith("bedrock-runtime.") || request.hostname === "gateway.invalid",
	)?.request;
	expect(new Headers(request?.headers).get("authorization")).toContain("Credential=role-access/");
	expect(new Headers(request?.headers).get("x-amz-security-token")).toBe("role-session");
}

test.each(["full", "relative", "token", "file"] as const)(
	"scoped ECS %s configuration reaches metadata and signs the Bedrock request",
	async (mode) => {
		await fixture(async ({ scope, files, requests, observations, complete }) => {
			Object.assign(
				scope,
				mode === "relative"
					? { AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/scoped-role" }
					: { AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/scoped-role" },
			);
			if (mode === "token") scope.AWS_CONTAINER_AUTHORIZATION_TOKEN = "scoped-inline-token";
			if (mode === "file")
				Object.assign(scope, {
					AWS_CONTAINER_AUTHORIZATION_TOKEN: "unused-inline-token",
					AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: files.metadata,
				});
			const before = Object.keys(scope).map((name) => process.env[name]);
			const result = await complete();
			expect(result).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "ready" }] });
			signed(requests);
			expect(requests).toHaveLength(2);
			const metadata = requests[0]?.request;
			expect(metadata?.hostname).toBe(mode === "relative" ? "169.254.170.2" : "metadata.invalid");
			expect(metadata?.path).toBe("/scoped-role");
			expect(new Headers(metadata?.headers).get("authorization")).toBe(
				mode === "token" ? "scoped-inline-token" : mode === "file" ? "scoped-file-token" : null,
			);
			for (const secret of [
				"role-access",
				"role-secret",
				"role-session",
				"scoped-inline-token",
				"scoped-file-token",
				"saved-bearer",
				"ambient-bearer",
			])
				expect(JSON.stringify({ observations, result })).not.toContain(secret);
			expect(Object.keys(scope).map((name) => process.env[name])).toEqual(before);
		});
	},
);

test.each(["none", "gateway", "regional"] as const)(
	"scoped web identity uses its own role, token and session through %s routing",
	async (proxy) => {
		await fixture(async ({ scope, files, requests, observations, complete }) => {
			Object.assign(scope, {
				AWS_WEB_IDENTITY_TOKEN_FILE: files.web,
				AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/scoped",
				...(proxy === "none" ? { AWS_ROLE_SESSION_NAME: "selected-session" } : {}),
			});
			const result = await complete({
				...(proxy === "gateway" && { gateway: true }),
				...(proxy !== "none" && {
					env: { HTTPS_PROXY: "http://127.0.0.1:3128", NO_PROXY: proxy === "regional" ? "unrelated.invalid" : "" },
				}),
			});
			expect(result.stopReason).toBe("stop");
			signed(requests);
			expect(requests).toHaveLength(2);
			const sts = requests[0];
			expect(sts?.request.hostname).toBe("sts.us-east-1.amazonaws.com");
			const body = new URLSearchParams(String(sts?.request.body));
			expect(body.get("RoleArn")).toBe(scope.AWS_ROLE_ARN);
			expect(body.get("WebIdentityToken")).toBe("scoped-web-token");
			expect(body.get("RoleSessionName")).toEqual(
				proxy === "none" ? "selected-session" : expect.stringMatching(/^tome-bedrock-/),
			);
			if (proxy !== "none") {
				expect(sts?.handler).toBe(requests[1]?.handler);
				expect((await sts?.handler.httpHandlerConfigs())?.httpsAgent).toBeInstanceOf(HttpsProxyAgent);
			}
			for (const secret of ["scoped-web-token", "role-secret", "role-session", "ambient-bearer", "saved-bearer"])
				expect(JSON.stringify({ observations, result })).not.toContain(secret);
		});
	},
);

test.each([
	{ AWS_CONTAINER_AUTHORIZATION_TOKEN: "orphan-token" },
	{ AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: "/missing-token" },
	{ AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/scoped" },
	{ AWS_WEB_IDENTITY_TOKEN_FILE: "/missing-token" },
	{ AWS_ROLE_SESSION_NAME: "orphan-session" },
	{ AWS_CONTAINER_CREDENTIALS_FULL_URI: "http://untrusted.invalid/role" },
] satisfies ProviderEnv[])(
	"an incomplete or unsafe scoped role fails before any SDK request: %j",
	async (configuration) => {
		await fixture(async ({ scope, requests, complete }) => {
			Object.assign(scope, configuration);
			expect((await complete()).stopReason).toBe("error");
			expect(requests).toEqual([]);
		});
	},
);

test.each(["container", "web"] as const)(
	"an unreadable scoped %s token cannot fall back to a saved or ambient account",
	async (source) => {
		await fixture(async ({ scope, files, requests, complete }) => {
			Object.assign(
				scope,
				source === "container"
					? {
							AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/role",
							AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: files.missing,
						}
					: {
							AWS_WEB_IDENTITY_TOKEN_FILE: files.missing,
							AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/scoped",
						},
			);
			expect((await complete()).stopReason).toBe("error");
			expect(requests).toEqual([]);
		});
	},
);

test.each(["metadata", "sts"] as const)(
	"a refused scoped %s credential request never falls back to another account",
	async (source) => {
		await fixture(async ({ scope, files, requests, observations, deny, complete }) => {
			Object.assign(
				scope,
				source === "metadata"
					? { AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/role" }
					: { AWS_WEB_IDENTITY_TOKEN_FILE: files.web, AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/scoped" },
			);
			deny[source] = true;
			const result = await complete();
			expect(result.stopReason).toBe("error");
			expect(requests.length).toBeGreaterThan(0);
			expect(
				requests.every(({ request }) =>
					source === "metadata" ? request.hostname === "metadata.invalid" : request.hostname.startsWith("sts."),
				),
			).toBe(true);
			for (const secret of ["ambient-bearer", "saved-bearer", "scoped-web-token", "ambient-secret", "saved-secret"])
				expect(JSON.stringify({ observations, result })).not.toContain(secret);
		});
	},
);

test.each(["metadata", "sts"] as const)("a new invocation reads a rotated scoped %s token file", async (source) => {
	await fixture(async ({ scope, files, requests, complete }) => {
		Object.assign(
			scope,
			source === "metadata"
				? {
						AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/role",
						AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: files.metadata,
					}
				: { AWS_WEB_IDENTITY_TOKEN_FILE: files.web, AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/scoped" },
		);
		expect((await complete()).stopReason).toBe("stop");
		await writeFile(source === "metadata" ? files.metadata : files.web, "rotated-scoped-token");
		expect((await complete()).stopReason).toBe("stop");
		const request = requests[2]?.request;
		expect(
			source === "metadata"
				? new Headers(request?.headers).get("authorization")
				: new URLSearchParams(String(request?.body)).get("WebIdentityToken"),
		).toBe("rotated-scoped-token");
	});
});

test("scoped role credentials fail before SDK construction outside Node", () => {
	const model = amazonBedrockProvider().getModels()[0];
	if (!model) throw new Error("The Bedrock catalog must contain a model");
	vi.stubGlobal("process", undefined);
	try {
		expect(() =>
			bedrockClient(model, {
				identity: { userAgent: "short" },
				env: { AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/role" },
			}),
		).toThrow("require Node.js");
	} finally {
		vi.unstubAllGlobals();
	}
});
