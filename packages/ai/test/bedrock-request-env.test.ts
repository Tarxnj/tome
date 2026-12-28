import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { resolveProviderAuth } from "../src/auth/resolve.ts";
import { createModels } from "../src/model-registry.ts";
import { amazonBedrockProvider } from "../src/providers/amazon-bedrock.ts";
import type { ProviderEnv } from "../src/types.ts";

const sdk = vi.hoisted(() => ({ configs: [] as Record<string, unknown>[], payloads: [] as unknown[] }));
vi.mock("@aws-sdk/client-bedrock-runtime", async (importOriginal) => {
	const original = await importOriginal<typeof import("@aws-sdk/client-bedrock-runtime")>();
	return {
		...original,
		BedrockRuntimeClient: class {
			constructor(configuration: Record<string, unknown>) {
				sdk.configs.push(configuration);
			}
			middlewareStack = { add() {} };
			async send(command: { input: unknown }) {
				sdk.payloads.push(command.input);
				return {
					$metadata: { httpStatusCode: 200 },
					stream: (async function* () {
						yield { messageStart: { role: "assistant" } };
						yield { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "ready" } } };
						yield { contentBlockStop: { contentBlockIndex: 0 } };
						yield { messageStop: { stopReason: "end_turn" } };
					})(),
				};
			}
			destroy() {}
		},
	};
});

beforeEach(() => {
	sdk.configs.length = sdk.payloads.length = 0;
	for (const name of Object.keys(process.env))
		if (name.startsWith("AWS_") || /^(?:https?|all|no)_proxy$/i.test(name)) vi.stubEnv(name, undefined);
	vi.stubEnv("AWS_REGION", "us-east-1");
	vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

function collection(store = new InMemoryCredentialStore()) {
	const models = createModels({ credentials: store }),
		provider = amazonBedrockProvider();
	const observations: unknown[] = [];
	models.setProvider(provider);
	const model = provider.getModels()[0];
	if (!model) throw new Error("The Bedrock catalog must contain a model");
	return {
		models,
		model,
		observations,
		complete: (env?: ProviderEnv, apiKey?: string) =>
			models.completeSimple(
				model,
				{ messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
				{
					...(env && { env }),
					...(apiKey !== undefined && { apiKey }),
					onPayload: (value) => {
						observations.push(value);
					},
					onResponse: (value) => {
						observations.push(value);
					},
					onProviderStreamEvent: (value) => {
						observations.push(value);
					},
				},
			),
	};
}

test.each([
	{
		name: "profile over ambient bearer",
		ambient: { AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer" },
		env: { AWS_PROFILE: "scoped" },
		expected: { profile: "scoped" },
	},
	{
		name: "static keys over ambient profile",
		ambient: { AWS_PROFILE: "ambient-profile" },
		env: { AWS_ACCESS_KEY_ID: "request-access", AWS_SECRET_ACCESS_KEY: "request-secret" },
		expected: { credentials: { accessKeyId: "request-access", secretAccessKey: "request-secret" } },
	},
	{
		name: "static keys over ambient bearer and session",
		ambient: {
			AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
			AWS_PROFILE: "ambient-profile",
			AWS_SESSION_TOKEN: "ambient-session",
		},
		env: { AWS_ACCESS_KEY_ID: "request-access", AWS_SECRET_ACCESS_KEY: "request-secret" },
		expected: { credentials: { accessKeyId: "request-access", secretAccessKey: "request-secret" } },
	},
	{
		name: "temporary static keys",
		ambient: {
			AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
			AWS_PROFILE: "ambient-profile",
			AWS_SESSION_TOKEN: "ambient-session",
		},
		env: {
			AWS_ACCESS_KEY_ID: "request-access",
			AWS_SECRET_ACCESS_KEY: "request-secret",
			AWS_SESSION_TOKEN: "request-session",
		},
		expected: {
			credentials: {
				accessKeyId: "request-access",
				secretAccessKey: "request-secret",
				sessionToken: "request-session",
			},
		},
	},
	{
		name: "static keys without a lone ambient session",
		ambient: { AWS_SESSION_TOKEN: "ambient-session" },
		env: { AWS_ACCESS_KEY_ID: "request-access", AWS_SECRET_ACCESS_KEY: "request-secret" },
		expected: { credentials: { accessKeyId: "request-access", secretAccessKey: "request-secret" } },
	},
	{
		name: "container source over ambient bearer",
		ambient: {
			AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
			AWS_PROFILE: "ambient-profile",
			AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: "/ambient-file",
		},
		env: { AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://metadata.invalid/role" },
		expected: { credentials: expect.any(Function) },
	},
	{
		name: "web identity over ambient bearer",
		ambient: {
			AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
			AWS_PROFILE: "ambient-profile",
			AWS_ROLE_SESSION_NAME: "ambient-session",
		},
		env: { AWS_WEB_IDENTITY_TOKEN_FILE: "/scoped-token", AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/scoped" },
		expected: { credentials: expect.any(Function) },
	},
] satisfies { name: string; ambient: ProviderEnv; env: ProviderEnv; expected: Record<string, unknown> }[])(
	"explicit request $name reaches SDK configuration through the default auth context",
	async ({ ambient, env, expected }) => {
		for (const [name, value] of Object.entries(ambient)) vi.stubEnv(name, value);
		const before = { ...env };
		const { complete, observations } = collection();
		const result = await complete(env);
		expect(result).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "ready" }] });
		expect(sdk.configs).toHaveLength(1);
		expect(sdk.configs[0]).toMatchObject(expected);
		expect(sdk.configs[0]).not.toHaveProperty("token");
		if (!env.AWS_PROFILE) expect(sdk.configs[0]).not.toHaveProperty("profile");
		if (!env.AWS_SESSION_TOKEN) expect(Object(sdk.configs[0]?.credentials)).not.toHaveProperty("sessionToken");
		for (const secret of [
			"ambient-bearer",
			"ambient-session",
			"request-access",
			"request-secret",
			"request-session",
			"/scoped-token",
		])
			expect(JSON.stringify({ result, payloads: sdk.payloads, observations })).not.toContain(secret);
		expect(env).toEqual(before);
		for (const [name, value] of Object.entries(ambient)) expect(process.env[name]).toBe(value);
	},
);

test.each([
	{ AWS_ACCESS_KEY_ID: "partial-access" },
	{ AWS_SECRET_ACCESS_KEY: "partial-secret" },
	{ AWS_SESSION_TOKEN: "partial-session" },
	{ AWS_PROFILE: "" },
	{ AWS_BEARER_TOKEN_BEDROCK: "" },
	{ AWS_WEB_IDENTITY_TOKEN_FILE: "/partial-file" },
	{ AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/partial" },
	{ AWS_CONTAINER_AUTHORIZATION_TOKEN: "partial-token" },
] satisfies ProviderEnv[])("an incomplete request credential family cannot borrow ambient fields: %j", async (env) => {
	for (const [name, value] of Object.entries({
		AWS_BEARER_TOKEN_BEDROCK: "ambient-bearer",
		AWS_PROFILE: "ambient-profile",
		AWS_ACCESS_KEY_ID: "ambient-access",
		AWS_SECRET_ACCESS_KEY: "ambient-secret",
		AWS_SESSION_TOKEN: "ambient-session",
		AWS_WEB_IDENTITY_TOKEN_FILE: "/ambient-file",
		AWS_ROLE_ARN: "arn:aws:iam::999999999999:role/ambient",
		AWS_CONTAINER_CREDENTIALS_FULL_URI: "https://ambient.invalid/role",
	}))
		vi.stubEnv(name, value);
	const store = new InMemoryCredentialStore();
	await store.modify("amazon-bedrock", async () => ({
		type: "api_key",
		env: { AWS_PROFILE: "saved-profile", AWS_ACCESS_KEY_ID: "saved-access", AWS_SECRET_ACCESS_KEY: "saved-secret" },
	}));
	const result = await collection(store).complete(env);
	expect(result.stopReason).toBe("error");
	for (const secret of ["ambient-bearer", "ambient-secret", "saved-secret", "saved-access"])
		expect(JSON.stringify(result)).not.toContain(secret);
	expect(sdk.configs).toEqual([]);
	expect(sdk.payloads).toEqual([]);
});

test("request keys override a saved profile while preserving saved non-credential configuration", async () => {
	vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "ambient-bearer");
	const store = new InMemoryCredentialStore(),
		saved = {
			type: "api_key" as const,
			env: {
				AWS_PROFILE: "saved-profile",
				AWS_BEARER_TOKEN_BEDROCK: "saved-bearer",
				AWS_SESSION_TOKEN: "saved-session",
				AWS_REGION: "eu-west-1",
			},
		};
	await store.modify("amazon-bedrock", async () => saved);
	expect(
		(
			await collection(store).complete({
				AWS_ACCESS_KEY_ID: "request-access",
				AWS_SECRET_ACCESS_KEY: "request-secret",
			})
		).stopReason,
	).toBe("stop");
	expect(sdk.configs[0]).toMatchObject({
		region: "eu-west-1",
		credentials: { accessKeyId: "request-access", secretAccessKey: "request-secret" },
	});
	expect(sdk.configs[0]).not.toHaveProperty("profile");
	expect(sdk.configs[0]).not.toHaveProperty("token");
	expect(sdk.configs[0]?.credentials).not.toHaveProperty("sessionToken");
	expect(await store.read("amazon-bedrock")).toEqual(saved);
});

test("a genuinely explicit request bearer retains priority over a request profile", async () => {
	vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "ambient-bearer");
	expect(
		(await collection().complete({ AWS_PROFILE: "scoped", AWS_BEARER_TOKEN_BEDROCK: "request-bearer" })).stopReason,
	).toBe("stop");
	expect(sdk.configs[0]).toMatchObject({
		token: { token: "request-bearer" },
		profile: "scoped",
		authSchemePreference: ["httpBearerAuth"],
	});
});

test.each([
	{
		name: "profile",
		options: { profile: "selected" },
		expected: { profile: "selected", authSchemePreference: ["sigv4"], credentials: expect.any(Function) },
	},
	{
		name: "bearerToken",
		options: { bearerToken: "selected-token" },
		expected: { token: { token: "selected-token" }, authSchemePreference: ["httpBearerAuth"] },
	},
])("a Bedrock $name option configures the model without ambient credentials", async ({ options, expected }) => {
	const { models, model } = collection();
	const context = { messages: [{ role: "user" as const, content: "Hello", timestamp: 0 }] };
	expect((await models.complete(model, context, options)).stopReason).toBe("stop");
	expect(sdk.configs).toHaveLength(1);
	expect(sdk.configs[0]).toMatchObject(expected);
	expect((await models.complete(model, context)).stopReason).toBe("error");
	expect(sdk.configs).toHaveLength(1);
});

test.each([{ profile: " " }, { bearerToken: "" }])(
	"an empty Bedrock option cannot select ambient credentials: %j",
	async (options) => {
		vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "ambient-bearer");
		const { models, model } = collection();
		const answer = await models
			.stream(model, { messages: [{ role: "user", content: "Hello", timestamp: 0 }] }, options)
			.result();
		expect(answer.stopReason).toBe("error");
		expect(answer.errorMessage).toContain("cannot be empty");
		expect(sdk.configs).toEqual([]);
	},
);

test("request credential selection does not query the fallback context", async () => {
	const env = vi.fn(async () => "ambient-secret"),
		provider = amazonBedrockProvider();
	expect(
		await resolveProviderAuth(
			provider,
			new InMemoryCredentialStore(),
			{ env, fileExists: async () => false },
			{ env: { AWS_PROFILE: "scoped" } },
		),
	).toMatchObject({ env: { AWS_PROFILE: "scoped" } });
	expect(env).not.toHaveBeenCalled();
});

test.each([undefined, "explicit-key"])(
	"a saved bearer key retains priority unless an explicit apiKey %s replaces it",
	async (apiKey) => {
		const store = new InMemoryCredentialStore();
		await store.modify("amazon-bedrock", async () => ({ type: "api_key", key: "saved-key" }));
		expect((await collection(store).complete({ AWS_PROFILE: "scoped" }, apiKey)).stopReason).toBe("stop");
		expect(sdk.configs[0]).toMatchObject({ token: { token: apiKey ?? "saved-key" } });
	},
);

test("a request bearerToken wins over apiKey and leaves the saved bearer intact", async () => {
	const store = new InMemoryCredentialStore();
	await store.modify("amazon-bedrock", async () => ({ type: "api_key", key: "saved-key" }));
	const { models, model, complete } = collection(store);
	const answer = await models.complete(
		model,
		{ messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
		{
			bearerToken: "selected-token",
			apiKey: "overridden-key",
		},
	);
	expect(answer.stopReason).toBe("stop");
	expect(sdk.configs[0]).toMatchObject({ token: { token: "selected-token" } });
	expect((await complete()).stopReason).toBe("stop");
	expect(sdk.configs[1]).toMatchObject({ token: { token: "saved-key" } });
});

test("request credential selection ends with the invocation", async () => {
	vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "ambient-bearer");
	const { complete } = collection();
	expect((await complete({ AWS_PROFILE: "scoped" })).stopReason).toBe("stop");
	expect((await complete()).stopReason).toBe("stop");
	expect(sdk.configs[0]).toMatchObject({ profile: "scoped" });
	expect(sdk.configs[0]).not.toHaveProperty("token");
	expect(sdk.configs[1]).toMatchObject({ token: { token: "ambient-bearer" } });
});

test.each([{}, { AWS_REGION: "eu-west-1" }] satisfies ProviderEnv[])(
	"request configuration without credentials preserves ordinary auth lookup: %j",
	async (env) => {
		vi.stubEnv("AWS_BEARER_TOKEN_BEDROCK", "ambient-bearer");
		expect((await collection().complete(env)).stopReason).toBe("stop");
		expect(sdk.configs[0]).toMatchObject({
			token: { token: "ambient-bearer" },
			region: env.AWS_REGION ?? "us-east-1",
		});
	},
);

test("an API-key resolver receives the unmerged request environment separately from ordinary context lookup", async () => {
	const requestEnv = { CHOICE: "request" };
	await resolveProviderAuth(
		{
			id: "fixture",
			auth: {
				apiKey: {
					name: "Fixture",
					async resolve({ requestEnv: supplied, ctx }) {
						expect(supplied).toBe(requestEnv);
						expect(await ctx.env("CHOICE")).toBe("request");
						expect(await ctx.env("OTHER")).toBe("ambient");
						return { auth: { apiKey: "selected" } };
					},
				},
			},
		},
		new InMemoryCredentialStore(),
		{ env: async () => "ambient", fileExists: async () => false },
		{ env: requestEnv },
	);
});
