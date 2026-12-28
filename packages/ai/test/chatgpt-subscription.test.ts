import { expectPresent } from "../../../test/expect-present.ts";
import { createServer, request as httpRequest } from "node:http";
import { afterEach, expect, test, vi } from "vitest";
import { openaiChatGPTOAuth as auth } from "../src/auth/oauth/openai-chatgpt.ts";
import { loadOpenAIChatGPTOAuth, registerBundledOAuthFlowLoaders } from "../src/auth/oauth/flow-loaders.ts";
import { registerLazyOAuthFlows } from "../src/lazy-oauth.ts";
import type { ProviderAuthInteraction, OAuthCredential } from "../src/auth/auth-provider.ts";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { builtinModels } from "../src/providers/all.ts";

// Isolate listeners from other providers' fixed callback ports while keeping the advertised redirect unchanged.
vi.mock("node:http", async (load) => {
	const http = await load<typeof import("node:http")>();
	return {
		...http,
		createServer: vi.fn((...args: Parameters<typeof http.createServer>) => {
			const server = http.createServer(...args),
				listen = server.listen.bind(server);
			vi.spyOn(server, "listen").mockImplementation((...args) =>
				Reflect.apply(listen, server, [0, "127.0.0.1", args.at(-1)]),
			);
			return server;
		}),
	};
});

const device = "b2ef30a8-f21a-4f2e-bb88-13dfbfe8abbc",
	client = "application-test";
const scope = "openid chatgpt.tokens.use.direct";
const token = {
	access_token: "new access",
	refresh_token: "new refresh",
	scope,
	expires_in: 600,
	id_token: "identity",
};
const prior: OAuthCredential = { type: "oauth", access: "old", refresh: "old refresh", expires: 0, clientId: client };
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function interaction(change?: (url: URL, signal: AbortSignal) => string | Promise<string>): ProviderAuthInteraction {
	let authorization: URL;
	return {
		signal: new AbortController().signal,
		notify(event) {
			if (event.type === "auth_url") authorization = new URL(event.url);
		},
		async prompt() {
			const callback = new URL(expectPresent(authorization.searchParams.get("redirect_uri")));
			callback.search = new URLSearchParams({
				code: "code",
				client_id: client,
				state: expectPresent(authorization.searchParams.get("state")),
			}).toString();
			return change ? change(callback, this.signal) : callback.toString();
		},
	};
}
function endpoint(value: unknown = token, status = 200) {
	const fetch = vi.fn(async () => Response.json(value, { status }));
	vi.stubGlobal("fetch", fetch);
	return fetch;
}

test("direct subscription registration, refresh, authentication and lazy loading retain the issued identity", async () => {
	const requests: URLSearchParams[] = [];
	vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
		requests.push(new URLSearchParams(String(init.body)));
		return Response.json(token);
	});
	const credential = await auth.login(interaction(), { getDeviceId: () => device, agentName: "Test agent" });
	expect(credential).toMatchObject({ access: token.access_token, clientId: client, scopes: scope.split(" ") });
	expect(requests[0]?.get("client_id")).toBe(client);
	expect(requests[0]?.get("code_verifier")).toBeTruthy();
	expect(await auth.toAuth(credential)).toEqual({ apiKey: token.access_token });
	expect(await auth.refresh(prior, new AbortController().signal)).toMatchObject({ refresh: token.refresh_token });
	expect(requests[1]?.get("grant_type")).toBe("refresh_token");
	registerLazyOAuthFlows();
	expect(await loadOpenAIChatGPTOAuth()).toBe(auth);
	registerBundledOAuthFlowLoaders({
		anthropic: () => auth,
		openaiCodex: () => auth,
		githubCopilot: () => auth,
		openrouter: () => auth,
		kimiCoding: () => auth,
		meta: () => auth,
		xai: () => auth,
	});
	expect(await loadOpenAIChatGPTOAuth()).toBe(auth);
});

test.each(["access_token", "refresh_token", "scope", "expires_in"])(
	"token responses validate %s at the boundary",
	async (field) => {
		endpoint({ ...token, [field]: field === "expires_in" ? -1 : " " });
		await expect(auth.refresh(prior, new AbortController().signal)).rejects.toThrow(`invalid ${field}`);
	},
);
test.each([{}, null, [], 12])("malformed token records are rejected: %j", async (value) => {
	endpoint(value);
	await expect(auth.refresh(prior, new AbortController().signal)).rejects.toThrow("token response");
});
test("ungranted scopes and credentials without an issued client ID cannot be refreshed", async () => {
	endpoint({ ...token, scope: "openid" });
	await expect(auth.refresh(prior, new AbortController().signal)).rejects.toThrow("grant did not include");
	await expect(auth.refresh({ ...prior, clientId: " " }, new AbortController().signal)).rejects.toThrow(
		"reconnect ChatGPT",
	);
});

test("API keys allow classifier models while a ChatGPT grant permits chat models only", async () => {
	const credentials = new InMemoryCredentialStore();
	const models = builtinModels({ credentials });
	await credentials.modify("openai", async () => ({ type: "api_key", key: "sk-test" }));
	expect((await models.getAvailableOfType("classifier", "openai")).length).toBeGreaterThan(0);
	await credentials.modify("openai", async () => ({ ...prior, expires: Date.now() + 3_600_000 }));
	expect(await models.getAvailableOfType("classifier", "openai")).toEqual([]);
	expect((await models.getAvailable("openai")).length).toBeGreaterThan(0);
});

test.each([false, true])(
	"a rejected token request reports its status even without a readable body: %s",
	async (unreadable) => {
		const response = new Response(null, { status: 503, statusText: "Unavailable" });
		if (unreadable) vi.spyOn(response, "text").mockRejectedValue(new Error("disconnected"));
		vi.stubGlobal("fetch", async () => response);
		await expect(auth.refresh(prior, new AbortController().signal)).rejects.toThrow(
			"OpenAI OAuth token request failed (503)",
		);
	},
);
test.each([undefined, "", "bad"])("registration requires a durable installation UUID: %j", async (id) => {
	await expect(auth.login(interaction(), id === undefined ? undefined : { getDeviceId: () => id })).rejects.toThrow(
		"requires a device ID",
	);
});

test.each([
	"not a URL",
	"https://elsewhere.invalid/auth/callback",
	"error",
	"missing-code",
	"missing-state",
	"wrong-state",
	"duplicate-client",
	"missing-client",
])("manual registration rejects invalid redirects before exchanging tokens: %s", async (fault) => {
	const fetch = endpoint();
	const ui = interaction((url) => {
		if (fault.startsWith("http") || fault === "not a URL") return fault;
		if (fault === "error") url.searchParams.set("error", "declined");
		if (fault === "missing-code") url.searchParams.delete("code");
		if (fault === "missing-state") url.searchParams.delete("state");
		if (fault === "wrong-state") url.searchParams.set("state", "wrong");
		if (fault === "duplicate-client") url.searchParams.append("client_id", "other");
		if (fault === "missing-client") url.searchParams.delete("client_id");
		return url.toString();
	});
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toThrow();
	expect(fetch).not.toHaveBeenCalled();
});

test("the HTTP callback can recover from an invalid registration and complete without a pasted URL", async () => {
	const nativeFetch = globalThis.fetch;
	endpoint();
	const ui = interaction(async (url) => {
		const server = expectPresent(vi.mocked(createServer).mock.results.at(-1)).value;
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("No TCP listener");
		url.port = String(address.port);
		const wrongPath = new URL(url);
		wrongPath.pathname = "/unrelated";
		expect((await nativeFetch(wrongPath)).status).toBe(404);
		expect((await nativeFetch(url, { method: "POST" })).status).toBe(404);
		const stale = new URL(url);
		stale.search = "?state=unrelated&error=declined";
		expect((await nativeFetch(stale)).status).toBe(400);
		const duplicate = new URL(url);
		duplicate.searchParams.append("code", "other");
		expect((await nativeFetch(duplicate)).status).toBe(400);
		expect(
			await new Promise<number>((resolve, reject) => {
				const request = httpRequest({ hostname: "127.0.0.1", port: address.port, path: "http://[" }, (response) => {
					response.resume();
					resolve(expectPresent(response.statusCode));
				});
				request.on("error", reject);
				request.end();
			}),
		).toBe(500);
		const invalid = new URL(url);
		invalid.searchParams.delete("client_id");
		expect((await nativeFetch(invalid)).status).toBe(400);
		expect((await nativeFetch(url)).status).toBe(200);
		return new Promise<string>(() => {});
	});
	expect(await auth.login(ui, { getDeviceId: () => device })).toMatchObject({ clientId: client });
});

test.each([200, 403])("the browser reports the actual token exchange result for HTTP %i", async (status) => {
	const browser = globalThis.fetch;
	endpoint(status === 200 ? token : "private provider response", status);
	const page = Promise.withResolvers<Response>();
	const ui = interaction((url) => {
		const address = expectPresent(vi.mocked(createServer).mock.results.at(-1)).value.address();
		if (!address || typeof address === "string") throw new Error("No TCP listener");
		url.port = String(address.port);
		page.resolve(browser(url));
		return new Promise<string>(() => {});
	});
	const login = auth.login(ui, { getDeviceId: () => device });
	if (status === 200) await expect(login).resolves.toMatchObject({ clientId: client });
	else await expect(login).rejects.toThrow("token request failed");
	const response = await page.promise;
	expect(response.status).toBe(status === 200 ? 200 : 502);
	expect(response.headers.get("cache-control")).toBe("no-store");
	expect(response.headers.get("referrer-policy")).toBe("no-referrer");
	const html = await response.text();
	expect(html).toContain(status === 200 ? "Sign-in complete" : "Sign-in failed");
	expect(html).not.toContain("private provider response");
});

test.each(["GET", "POST"])("an authorization error without a state rejects the callback login: %s", async (method) => {
	const nativeFetch = globalThis.fetch;
	const fetch = endpoint();
	const ui = interaction(async (url) => {
		const address = expectPresent(vi.mocked(createServer).mock.results.at(-1)).value.address();
		if (!address || typeof address === "string") throw new Error("No TCP listener");
		url.port = String(address.port);
		url.search = "?error=declined";
		expect((await nativeFetch(url, { method })).status).toBe(400);
		return "no successful authorization";
	});
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toThrow("ChatGPT authorization failed");
	expect(fetch).not.toHaveBeenCalled();
});

test.each([
	new Error("listener unavailable"),
	Object.assign(new Error("permission denied"), { code: "EACCES" }),
	"unavailable",
])("a callback listener failure is not mislabeled as an occupied port: %j", async (failure) => {
	vi.mocked(createServer).mockImplementationOnce(() => {
		throw failure;
	});
	await expect(auth.login(interaction(), { getDeviceId: () => device })).rejects.toBe(failure);
});

test("cancellation while binding the port closes the listener before registration", async () => {
	const controller = new AbortController();
	const ui = interaction();
	ui.signal = controller.signal;
	const create = vi.mocked(createServer);
	const make = expectPresent(create.getMockImplementation());
	create.mockImplementationOnce((...args) => {
		const server = make(...args);
		server.once("listening", () => controller.abort());
		return server;
	});
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toThrow("Login cancelled");
	expect(expectPresent(create.mock.results.at(-1)).value.listening).toBe(false);
});

test("a listener error after binding rejects the pending login and closes the listener", async () => {
	const failure = new Error("listener lost");
	const ui = interaction(() => {
		expectPresent(vi.mocked(createServer).mock.results.at(-1)).value.emit("error", failure);
		return new Promise<string>(() => {});
	});
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toBe(failure);
});

test.each([false, true])(
	"a registration needs an ID token and handles request failures: httpFailure=%s",
	async (httpFailure) => {
		endpoint({ ...token, id_token: "" }, httpFailure ? 403 : 200);
		await expect(auth.login(interaction(), { getDeviceId: () => device })).rejects.toThrow(
			httpFailure ? "token request failed (403)" : "ID token",
		);
	},
);

test("cancellation closes the callback listener and an occupied callback port is reported", async () => {
	const controller = new AbortController(),
		ui = interaction();
	ui.signal = controller.signal;
	ui.prompt = async () => {
		controller.abort();
		throw new Error("Prompt cancelled");
	};
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toThrow("Login cancelled");
	vi.mocked(createServer).mockImplementationOnce(() => {
		throw Object.assign(new Error("bind refused"), { code: "EADDRINUSE" });
	});
	await expect(auth.login(interaction(), { getDeviceId: () => device })).rejects.toThrow("port 1455");
});

test("manual denial never starts token exchange", async () => {
	const exchange = endpoint();
	const ui = interaction((url) => {
		url.search = "?error=access_denied";
		return url.href;
	});
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toThrow(
		"ChatGPT authorization failed: access_denied",
	);
	expect(exchange).not.toHaveBeenCalled();
});
test("a cancelled registration does not bind a port or open the browser", async () => {
	const ui = { ...interaction(), signal: AbortSignal.abort(), notify: vi.fn() };
	const calls = vi.mocked(createServer).mock.calls.length;
	await expect(auth.login(ui, { getDeviceId: () => device })).rejects.toThrow("Login cancelled");
	expect(createServer).toHaveBeenCalledTimes(calls);
	expect(ui.notify).not.toHaveBeenCalled();
});

test("a browser disconnect during exchange cannot discard successful registration or leak its listener", async () => {
	const exchange = endpoint();
	const display = vi.fn(() => {
		throw new Error("Browser disconnected");
	});
	const close = vi.fn();
	const ui = interaction((url) => {
		const server = expectPresent(vi.mocked(createServer).mock.results.at(-1)).value;
		const writeHead = vi.fn();
		server.emit("request", { method: "GET" }, { writeHead, end: vi.fn() });
		expect(writeHead).toHaveBeenCalledWith(404, expect.anything());
		const request = { method: "GET", url: url.href };
		server.emit("request", request, { writeHead: display, destroy: close });
		server.emit("request", request, { writeHead, end: vi.fn() });
		expect(writeHead).toHaveBeenLastCalledWith(409, expect.anything());
		return new Promise<string>(() => {});
	});
	try {
		await expect(auth.login(ui, { getDeviceId: () => device })).resolves.toMatchObject({ clientId: client });
		expect(display).toHaveBeenCalledOnce();
		expect(close).toHaveBeenCalledOnce();
		expect(exchange).toHaveBeenCalledOnce();
		expect(expectPresent(vi.mocked(createServer).mock.results.at(-1)).value.listening).toBe(false);
	} finally {
		const server = expectPresent(vi.mocked(createServer).mock.results.at(-1)).value;
		if (server.listening) server.close();
	}
});
