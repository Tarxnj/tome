import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { bedrockReplyFrames } from "./fixtures/bedrock-frames.ts";
import type { HttpRequest } from "@smithy/types";
import { afterEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { createModels } from "../src/model-registry.ts";
import { amazonBedrockProvider } from "../src/providers/amazon-bedrock.ts";

const transport = vi.hoisted(() => ({ requests: [] as HttpRequest[], failure: undefined as Error | undefined }));
vi.mock("@aws-sdk/client-bedrock-runtime", async (importOriginal) => {
	const original = await importOriginal<typeof import("@aws-sdk/client-bedrock-runtime")>();
	return {
		...original,
		BedrockRuntimeClient: class extends original.BedrockRuntimeClient {
			constructor(config: ConstructorParameters<typeof original.BedrockRuntimeClient>[0]) {
				super({
					...config,
					requestHandler: {
						async handle(request: HttpRequest) {
							transport.requests.push(request);
							if (transport.failure) throw transport.failure;
							return {
								response: {
									statusCode: 200,
									headers: { "content-type": "application/vnd.amazon.eventstream" },
									body: Readable.from(bedrockReplyFrames()),
								},
							};
						},
					},
				});
			}
		},
	};
});

afterEach(() => {
	transport.requests.length = 0;
	transport.failure = undefined;
	vi.unstubAllEnvs();
});

test.each([
	...(["bearer", "profile", "static", "session", "skip"] as const).flatMap((mode) =>
		[false, true].map((competing) => ({ mode, competing, failed: false })),
	),
	{ mode: "session" as const, competing: true, failed: true },
])(
	"a scoped Bedrock $mode credential reaches SDK invocation with competing credentials=$competing and failure=$failed",
	async ({ mode, competing, failed }) => {
		const directory = await mkdtemp(join(tmpdir(), "tome-bedrock-scoped-"));
		try {
			const credentials = join(directory, "credentials"),
				config = join(directory, "config");
			await writeFile(config, "");
			await writeFile(
				credentials,
				"[default]\naws_access_key_id=ambient-access\naws_secret_access_key=ambient-secret\n[scoped]\naws_access_key_id=scoped-access\naws_secret_access_key=scoped-secret\n",
			);
			for (const name of Object.keys(process.env))
				if (name.startsWith("AWS_") || /^(?:https?|all|no)_proxy$/i.test(name)) vi.stubEnv(name, undefined);
			for (const [name, value] of Object.entries({
				AWS_SHARED_CREDENTIALS_FILE: credentials,
				AWS_CONFIG_FILE: config,
				AWS_EC2_METADATA_DISABLED: "true",
				AWS_MAX_ATTEMPTS: "1",
				AWS_REGION: "us-east-1",
				...(competing
					? {
							AWS_PROFILE: "default",
							AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
							AWS_SESSION_TOKEN: "ambient-session",
						}
					: {}),
			}))
				vi.stubEnv(name, value);
			const scoped: Record<string, string> =
				mode === "bearer" || mode === "skip"
					? { AWS_BEARER_TOKEN_BEDROCK: "scoped-bearer" }
					: mode === "profile"
						? { AWS_PROFILE: "scoped" }
						: {
								AWS_ACCESS_KEY_ID: "scoped-access",
								AWS_SECRET_ACCESS_KEY: "scoped-secret",
								...(mode === "session" ? { AWS_SESSION_TOKEN: "scoped-session" } : {}),
							};
			const authVariables = [
				"AWS_PROFILE",
				"AWS_BEARER_TOKEN_BEDROCK",
				"AWS_ACCESS_KEY_ID",
				"AWS_SECRET_ACCESS_KEY",
				"AWS_SESSION_TOKEN",
			];
			const ambient = authVariables.map((name) => process.env[name]);
			if (failed) transport.failure = new Error("Synthetic invocation failure");
			const store = new InMemoryCredentialStore();
			if (competing)
				await store.modify("amazon-bedrock", async () => ({
					type: "api_key",
					env: {
						AWS_BEARER_TOKEN_BEDROCK: "saved-bearer",
						AWS_SESSION_TOKEN: "saved-session",
						AWS_REGION: "us-east-1",
					},
				}));
			const models = createModels({
				credentials: store,
				authContext: { env: async (name) => scoped[name], fileExists: async () => false },
			});
			const provider = amazonBedrockProvider();
			models.setProvider(provider);
			const model = provider.getModels()[0];
			if (!model) throw new Error("The Bedrock catalog must contain a model");
			const observations: unknown[] = [];
			observations.push(await models.checkAuth(provider.id));
			const result = await models.completeSimple(
				model,
				{ messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
				{
					...(mode === "skip" && { env: { AWS_BEDROCK_SKIP_AUTH: "1" } }),
					onPayload: (payload) => {
						observations.push(payload);
					},
					onResponse: (response) => {
						observations.push(response);
					},
				},
			);
			expect(result).toMatchObject(
				failed
					? { stopReason: "error", content: [], errorMessage: "Synthetic invocation failure" }
					: { stopReason: "stop", content: [{ type: "text", text: "ready" }] },
			);
			expect(transport.requests).toHaveLength(1);
			const request = transport.requests[0];
			const headers = new Headers(request?.headers);
			expect(headers.get("authorization")).toEqual(
				mode === "bearer"
					? "Bearer scoped-bearer"
					: expect.stringContaining(`Credential=${mode === "skip" ? "dummy-access-key" : "scoped-access"}/`),
			);
			expect(headers.get("x-amz-security-token")).toBe(mode === "session" ? "scoped-session" : null);
			for (const secret of [
				"scoped-bearer",
				"scoped-access",
				"scoped-secret",
				"scoped-session",
				"saved-bearer",
				"saved-session",
			])
				expect(JSON.stringify({ observations, result, body: request?.body })).not.toContain(secret);
			expect(authVariables.map((name) => process.env[name])).toEqual(ambient);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	},
);
