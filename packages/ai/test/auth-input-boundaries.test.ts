import { afterEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { envApiKeyAuth } from "../src/auth/methods.ts";
import { openRouterOAuth } from "../src/auth/oauth/openrouter.ts";
import { xaiOAuth } from "../src/auth/oauth/xai.ts";
import type { AuthEvent, AuthInteraction, AuthPrompt, OAuthCredential } from "../src/auth/auth-provider.ts";
import { createModels } from "../src/model-registry.ts";
import { amazonBedrockProvider } from "../src/providers/amazon-bedrock.ts";
import { fauxProvider } from "../src/providers/faux.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

test("API-key login prompts for a secret and stores it for the registered provider", async () => {
	const credentials = new InMemoryCredentialStore(),
		models = createModels({ credentials });
	models.setProvider({ ...fauxProvider().provider, auth: { apiKey: envApiKeyAuth("Local key", []) } });
	const prompts: AuthPrompt[] = [];
	expect(
		await models.login("faux", "api_key", {
			prompt: async (prompt) => {
				prompts.push(prompt);
				return "local-secret";
			},
			notify() {},
		}),
	).toEqual({ type: "api_key", key: "local-secret" });
	expect(prompts).toEqual([{ type: "secret", message: "Enter Local key" }]);
	expect(await credentials.read("faux")).toEqual({ type: "api_key", key: "local-secret" });
	expect(await models.getAuth("faux")).toEqual({
		auth: { apiKey: "local-secret" },
		env: undefined,
		source: "stored credential",
	});
});

test("an extension login receives optional text answers without changing later prompts", async () => {
	const credentials = new InMemoryCredentialStore(),
		models = createModels({ credentials }),
		prompts: AuthPrompt[] = [],
		answers: string[] = [];
	const credential: OAuthCredential = {
		type: "oauth",
		access: "fixture-access",
		refresh: "fixture-refresh",
		expires: Date.now() + 3600000,
	};
	models.setProvider({
		...fauxProvider().provider,
		auth: {
			oauth: {
				name: "Extension account",
				async login({ prompt }) {
					answers.push(await prompt({ type: "text", message: "Organization, if any", optional: true }));
					answers.push(await prompt({ type: "secret", message: "Account secret" }));
					return credential;
				},
				refresh: async (current) => current,
				toAuth: async (current) => ({ apiKey: current.access }),
			},
		},
	});
	expect(
		await models.login("faux", "oauth", {
			prompt: async (prompt) => {
				prompts.push(prompt);
				return prompt.type === "text" ? "" : "fixture-secret";
			},
			notify() {},
		}),
	).toEqual(credential);
	expect(prompts).toEqual([
		{ type: "text", message: "Organization, if any", optional: true },
		{ type: "secret", message: "Account secret" },
	]);
	expect(answers).toEqual(["", "fixture-secret"]);
	expect(await credentials.read("faux")).toEqual(credential);
});

test("login keeps the receiver of a host's prompt and notification methods", async () => {
	class Login implements AuthInteraction {
		readonly #answers = ["aws-profile", "fixture-profile"];
		readonly events: AuthEvent[] = [];
		async prompt() {
			return this.#answers.shift() ?? "";
		}
		notify(event: AuthEvent) {
			this.events.push(event);
		}
	}
	const login = new Login();
	const models = createModels();
	const provider = amazonBedrockProvider();
	models.setProvider(provider);
	expect(await models.login(provider.id, "api_key", login)).toEqual({
		type: "api_key",
		env: { AWS_PROFILE: "fixture-profile" },
	});
	expect(login.events).toMatchObject([{ type: "info" }]);
});

test.each(["before", "during"] as const)(
	"cancelling %s an API-key prompt does not save its response",
	async (stage) => {
		const credentials = new InMemoryCredentialStore(),
			models = createModels({ credentials }),
			controller = new AbortController();
		models.setProvider({ ...fauxProvider().provider, auth: { apiKey: envApiKeyAuth("Local key", []) } });
		const failure = new Error("Prompt cancelled"),
			prompt = vi.fn(async () => {
				controller.abort(failure);
				return "discarded";
			});
		if (stage === "before") controller.abort(failure);
		await expect(models.login("faux", "api_key", { signal: controller.signal, prompt, notify() {} })).rejects.toBe(
			failure,
		);
		expect(prompt).toHaveBeenCalledTimes(stage === "before" ? 0 : 1);
		expect(await credentials.list()).toEqual([]);
	},
);

test("auth environment overrides retain access to the caller's ambient credential files", async () => {
	const files: string[] = [],
		models = createModels({
			authContext: {
				env: async (name) => (name === "AMBIENT" ? "ambient-value" : undefined),
				fileExists: async (path) => {
					files.push(path);
					return path === "identity.json";
				},
			},
		});
	models.setProvider({
		...fauxProvider().provider,
		auth: {
			apiKey: {
				name: "File identity",
				async resolve({ ctx }) {
					return {
						auth: {
							apiKey: (await ctx.fileExists("identity.json"))
								? `${await ctx.env("OVERRIDE")}:${await ctx.env("AMBIENT")}`
								: "absent",
						},
					};
				},
			},
		},
	});
	expect(await models.getAuth("faux", { env: { OVERRIDE: "override-value" } })).toEqual({
		auth: { apiKey: "override-value:ambient-value" },
	});
	expect(files).toEqual(["identity.json"]);
});

test.each([
	{ body: { error_description: "Denied by account" }, detail: "" },
	{ body: { message: "Denied by gateway" }, detail: "" },
	{ body: { error: "invalid_code" }, detail: "" },
	{ body: { error: { message: "Nested refusal" } }, detail: "" },
	{ body: { error: { code: "invalid_grant", message: "Nested refusal" } }, detail: ": invalid_grant" },
	{ body: { error: [] }, detail: "" },
	{ body: null, detail: "" },
])("OpenRouter relays known error codes only for $body", async ({ body, detail }) => {
	const exchange = vi.fn(async () => Response.json(body, { status: 403 }));
	vi.stubGlobal("fetch", exchange);
	await expect(
		openRouterOAuth.login({
			signal: new AbortController().signal,
			prompt: async () => "code=offline-code",
			notify() {},
		}),
	).rejects.toMatchObject({ message: `OpenRouter OAuth key exchange failed (HTTP 403)${detail}` });
	expect(exchange).toHaveBeenCalledOnce();
});

test.each([
	{ status: 200, body: "invalid JSON", detail: "invalid JSON" },
	{ status: 401, body: "invalid JSON", detail: "HTTP 401" },
	{ status: 200, body: "[]", detail: 'no "key"' },
	{ status: 200, body: '{"key":""}', detail: 'no "key"' },
])("OpenRouter rejects malformed exchange replies with status $status", async ({ status, body, detail }) => {
	vi.stubGlobal("fetch", async () => new Response(body, { status }));
	await expect(
		openRouterOAuth.login({ signal: new AbortController().signal, prompt: async () => "offline-code", notify() {} }),
	).rejects.toThrow(detail);
});

test.each(["cancelled", "timeout"] as const)("OpenRouter aborts an in-flight key exchange when %s", async (mode) => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const controller = new AbortController(),
		entered = Promise.withResolvers<AbortSignal>();
	vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
		const signal = init?.signal;
		if (!signal) throw new Error("Exchange did not carry cancellation");
		entered.resolve(signal);
		return new Promise<Response>((_resolve, reject) =>
			signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
		);
	});
	const login = openRouterOAuth.login({ signal: controller.signal, prompt: async () => "offline-code", notify() {} });
	const rejected = expect(login).rejects.toThrow(
		mode === "cancelled" ? "Login cancelled" : "token exchange timed out",
	);
	const exchangeSignal = await entered.promise;
	if (mode === "cancelled") controller.abort();
	else await vi.advanceTimersByTimeAsync(30_000);
	await rejected;
	expect(exchangeSignal.aborted).toBe(true);
	expect(vi.getTimerCount()).toBe(0);
});

const previous: OAuthCredential = { type: "oauth", access: "old", refresh: "refresh", expires: 0 };
test.each([
	{
		status: 401,
		body: { error: "invalid_grant", error_description: "Expired grant" },
		detail: "HTTP 401): invalid_grant",
	},
	{ status: 403, body: { error: 4, error_description: "Denied" }, detail: "HTTP 403" },
	{ status: 500, body: {}, detail: "HTTP 500" },
	{ status: 200, body: [], detail: "access_token" },
	{ status: 200, body: { access_token: "next", expires_in: 0 }, detail: "expires_in" },
])("xAI refresh rejects an invalid token reply: $detail", async ({ status, body, detail }) => {
	vi.stubGlobal("fetch", async () => Response.json(body, { status }));
	await expect(xaiOAuth.refresh(previous, new AbortController().signal)).rejects.toThrow(detail);
	expect(previous).toEqual({ type: "oauth", access: "old", refresh: "refresh", expires: 0 });
});

test("xAI refresh retains the previous refresh token and supplies its default token lifetime", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(1_800_000_000_000);
	vi.stubGlobal("fetch", async () => Response.json({ access_token: "next" }));
	expect(await xaiOAuth.refresh(previous, new AbortController().signal)).toEqual({
		type: "oauth",
		access: "next",
		refresh: "refresh",
		expires: 1_800_003_300_000,
	});
});

test.each(["network", "json", "cancelled network", "cancelled json"] as const)(
	"xAI reports a %s failure before requesting browser authorization",
	async (mode) => {
		const controller = new AbortController(),
			failure = new Error("Authorization service offline"),
			notify = vi.fn();
		const reply = new Response("unreadable", { status: 502 });
		if (mode.endsWith("json"))
			vi.spyOn(reply, "json").mockImplementation(async () => {
				if (mode.startsWith("cancelled")) controller.abort();
				throw new SyntaxError("Invalid JSON");
			});
		const send = vi.fn(async () => {
			if (mode.endsWith("json")) return reply;
			if (mode.startsWith("cancelled")) controller.abort();
			throw failure;
		});
		vi.stubGlobal("fetch", send);
		const login = xaiOAuth.login({ signal: controller.signal, prompt: async () => "", notify });
		if (mode === "network") await expect(login).rejects.toBe(failure);
		else await expect(login).rejects.toThrow(mode === "json" ? "invalid JSON (HTTP 502)" : "Login cancelled");
		expect(notify).not.toHaveBeenCalled();
		expect(send).toHaveBeenCalledOnce();
	},
);

test.each([
	{ error: "access_denied", message: "denied" },
	{ error: "authorization_denied", message: "denied" },
	{ error: "expired_token", message: "expired" },
	{ error: "invalid_grant", message: "HTTP 400): invalid_grant" },
])("xAI stops device polling on $error without accepting credentials", async ({ error, message }) => {
	vi.useFakeTimers();
	const send = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json({
				device_code: "device",
				user_code: "user",
				verification_uri: "https://accounts.x.ai/device",
				interval: 1,
				expires_in: 60,
			}),
		)
		.mockResolvedValueOnce(Response.json({ error, error_description: "grant refused" }, { status: 400 }));
	vi.stubGlobal("fetch", send);
	const notify = vi.fn();
	const rejected = expect(
		xaiOAuth.login({ signal: new AbortController().signal, prompt: async () => "", notify }),
	).rejects.toThrow(message);
	await Promise.all([rejected, vi.advanceTimersByTimeAsync(1000)]);
	expect(send).toHaveBeenCalledTimes(2);
	expect(notify).toHaveBeenCalledOnce();
	expect(vi.getTimerCount()).toBe(0);
});

test.each(["http://accounts.x.ai/device", "javascript:alert(1)", "not a URL"])(
	"xAI rejects the verification address %s before notifying the caller",
	async (verificationUri) => {
		const send = vi.fn(async () =>
			Response.json({ device_code: "device", user_code: "user", verification_uri: verificationUri, expires_in: 60 }),
		);
		vi.stubGlobal("fetch", send);
		const notify = vi.fn();
		await expect(
			xaiOAuth.login({ signal: new AbortController().signal, prompt: async () => "", notify }),
		).rejects.toThrow("Untrusted verification URI");
		expect(notify).not.toHaveBeenCalled();
		expect(send).toHaveBeenCalledOnce();
	},
);

test("xAI preserves an authorization refusal before device polling starts", async () => {
	const send = vi.fn(async () =>
		Response.json({ error: "access_denied", error_description: "Subscription required" }, { status: 403 }),
	);
	vi.stubGlobal("fetch", send);
	const notify = vi.fn();
	await expect(
		xaiOAuth.login({ signal: new AbortController().signal, prompt: async () => "", notify }),
	).rejects.toThrow("device authorization failed (HTTP 403): access_denied");
	expect(notify).not.toHaveBeenCalled();
	expect(send).toHaveBeenCalledOnce();
});

test.each(["https://accounts.x.ai/device?user=user", ""])(
	"xAI selects verification URL %s and backs off when no interval is supplied",
	async (complete) => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		const send = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json({
					device_code: "device",
					user_code: "user",
					verification_uri: "https://accounts.x.ai/device",
					verification_uri_complete: complete,
					interval: 1,
					expires_in: 60,
				}),
			)
			.mockResolvedValueOnce(Response.json({ error: "slow_down" }, { status: 400 }))
			.mockResolvedValueOnce(Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600 }));
		vi.stubGlobal("fetch", send);
		const notify = vi.fn(),
			login = xaiOAuth.login({ signal: new AbortController().signal, prompt: async () => "", notify });
		await vi.advanceTimersByTimeAsync(6999);
		expect(send).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(await login).toMatchObject({ type: "oauth", access: "access", refresh: "refresh" });
		expect(send).toHaveBeenCalledTimes(3);
		expect(notify).toHaveBeenCalledWith(
			expect.objectContaining({ type: "device_code", verificationUri: complete || "https://accounts.x.ai/device" }),
		);
		expect(vi.getTimerCount()).toBe(0);
	},
);

test("a credential write failure after admission remains an authentication error", async () => {
	const credentials = new InMemoryCredentialStore();
	const cause = new Error("Storage full");
	credentials.modify = async (_id, mutate) => {
		await mutate(undefined);
		throw cause;
	};
	const models = createModels({ credentials });
	models.setProvider({ ...fauxProvider().provider, auth: { apiKey: envApiKeyAuth("Key", []) } });
	await expect(
		models.login("faux", "api_key", { prompt: async () => "fixture-key", notify() {} }),
	).rejects.toMatchObject({ cause, message: "Credential store modify failed for faux: Storage full" });
	expect(await credentials.read("faux")).toBeUndefined();
});
test("a stored Bedrock credential can specify its SDK region without an explicit key", async () => {
	const credentials = new InMemoryCredentialStore();
	const models = createModels({
		credentials,
		authContext: { env: async () => undefined, fileExists: async () => false },
	});
	models.setProvider(amazonBedrockProvider());
	const env = { AWS_REGION: "us-west-2" };
	await credentials.modify("amazon-bedrock", async () => ({ type: "api_key", env }));
	expect(await models.getAuth("amazon-bedrock")).toMatchObject({ source: "stored credential", env });
});
