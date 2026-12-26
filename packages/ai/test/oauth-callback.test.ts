import { getEventListeners } from "node:events";
import { expect, it } from "vitest";
import {
	manualCode,
	startOAuthCallbackServer,
	waitForCallbackOrManualInput,
} from "../src/auth/oauth/callback-server.ts";
import type { ProviderAuthInteraction } from "../src/auth/auth-provider.ts";

const local = { providerName: "Local", host: "127.0.0.1", port: 0, path: "/callback" };

it("binds each login to its own redirect, state and exchange even if the options are reused", async () => {
	const options = { ...local, state: "first", complete: async (code: string) => code };
	const pending = startOAuthCallbackServer(options);
	options.path = "/second";
	options.state = "second";
	options.complete = async () => "other";
	const server = await pending;
	try {
		expect(new URL(server.redirectUri).pathname).toBe("/callback");
		expect((await fetch(`${server.redirectUri}?state=second&code=wrong`)).status).toBe(400);
		expect((await fetch(`${server.redirectUri}?state=first&code=original`)).status).toBe(200);
		await expect(server.wait()).resolves.toBe("original");
	} finally {
		server.close();
	}
});

it("closes a callback cancelled while its listener is starting", async () => {
	const controller = new AbortController();
	const pending = startOAuthCallbackServer({ ...local, signal: controller.signal, complete: async (code) => code });
	controller.abort();
	await expect(pending).rejects.toThrow("Login cancelled");
});

it("settles an exchange even when the provider throws an object with no string representation", async () => {
	const failure: unknown = Object.create(null);
	const server = await startOAuthCallbackServer({
		...local,
		complete: async () => {
			throw failure;
		},
	});
	try {
		expect((await fetch(`${server.redirectUri}?code=one`)).status).toBe(502);
		await expect(server.wait()).rejects.toMatchObject({ message: "Login failed", cause: failure });
	} finally {
		server.close();
	}
});

it("keeps callback identity and removes the original signal listener when options change", async () => {
	const original = new AbortController();
	const options = {
		providerName: "Initial",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		signal: original.signal,
		complete: async (code: string) => code,
	};
	const server = await startOAuthCallbackServer(options);
	try {
		options.providerName = "Changed";
		options.signal = new AbortController().signal;
		const page = await fetch(`${server.redirectUri}?error=denied&error_description=confidential-access-token`);
		expect(page.status).toBe(400);
		expect(await page.text()).not.toContain("confidential-access-token");
		await expect(server.wait()).rejects.toMatchObject({ message: "Initial authorization failed: denied" });
		expect(getEventListeners(original.signal, "abort")).toEqual([]);
	} finally {
		server.close();
	}
});

it("an expired callback rejects its waiter and refuses a later authorization code", async () => {
	let exchanges = 0;
	const server = await startOAuthCallbackServer({
		providerName: "Expired",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		timeoutMs: 1,
		complete: async () => {
			exchanges++;
			return "unexpected";
		},
	});
	try {
		await expect(server.wait()).rejects.toThrow("sign-in timed out");
		expect((await fetch(`${server.redirectUri}?code=late`)).status).toBe(409);
		expect(exchanges).toBe(0);
	} finally {
		server.close();
	}
});

it.each([new Error("Exchange refused"), "Exchange refused"])(
	"a failed exchange settles its waiter and returns an error page: %s",
	async (failure) => {
		const server = await startOAuthCallbackServer({
			providerName: "Failed",
			host: "127.0.0.1",
			port: 0,
			path: "/callback",
			complete: async () => {
				throw failure;
			},
		});
		try {
			const page = await fetch(`${server.redirectUri}?code=offline`);
			expect(page.status).toBe(502);
			const html = await page.text();
			expect(html).toContain("Sign-in failed");
			expect(html).not.toContain("Exchange refused");
			await expect(server.wait()).rejects.toThrow("Exchange refused");
		} finally {
			server.close();
		}
	},
);

it.each([
	"code=one&code=two",
	"code=ok&state=extra",
	"code=ok&%73tate=expected",
	"code=ok&extension=a&extension=b",
	"code=ok&error=denied",
	"code=ok&error_description=denied",
	"code=ok&error_uri=invalid",
	"code=ok&iss=",
	"error=%20",
])("ambiguous redirects leave the login open for a valid retry (%s)", async (fields) => {
	const query = `state=expected&${fields}`;
	const server = await startOAuthCallbackServer({ ...local, state: "expected", complete: async (code) => code });
	try {
		const rejected = await fetch(`${server.redirectUri}?${query}`);
		expect(rejected.status).toBe(400);
		const accepted = await fetch(`${server.redirectUri}?state=expected&code=retry&extra=ok`);
		expect(accepted.status).toBe(200);
		expect(await server.wait()).toBe("retry");
		expect(manualCode(`${server.redirectUri}?${query}`).code).toBeUndefined();
	} finally {
		server.close();
	}
});

it("invalid callback requests do not consume the state-bound authorization attempt", async () => {
	const codes: string[] = [];
	const server = await startOAuthCallbackServer({
		providerName: "Stateful",
		host: "127.0.0.1",
		redirectHost: "::1",
		port: 0,
		path: "/callback",
		state: "expected",
		complete: async (code) => {
			codes.push(code);
			return "credential";
		},
	});
	const advertised = new URL(server.redirectUri);
	expect(advertised.hostname).toBe("[::1]");
	const base = `http://127.0.0.1:${advertised.port}`;
	try {
		for (const [path, method, status] of [
			["/other?state=expected&code=ignored", "GET", 404],
			["/callback?state=expected&code=ignored", "POST", 404],
			["/callback?state=wrong&code=ignored", "GET", 400],
			["/callback?state=expected", "GET", 400],
		] satisfies [string, string, number][]) {
			const response = await fetch(`${base}${path}`, { method });
			expect(response.status).toBe(status);
			expect(response.headers.get("cache-control")).toBe("no-store");
		}
		expect(codes).toEqual([]);
		expect((await fetch(`${base}/callback?state=expected&code=accepted`)).status).toBe(200);
		expect(await server.wait()).toBe("credential");
		expect(codes).toEqual(["accepted"]);
	} finally {
		server.close();
	}
});

it("a JavaScript prompt that closes without returning text yields an empty manual code and releases its signal", async () => {
	const signals: AbortSignal[] = [];
	const interaction = {
		signal: new AbortController().signal,
		notify() {},
		async prompt(prompt: Parameters<ProviderAuthInteraction["prompt"]>[0]) {
			if (prompt.signal) signals.push(prompt.signal);
			return undefined;
		},
	};
	const result: unknown = await Reflect.apply(waitForCallbackOrManualInput, undefined, [
		interaction,
		undefined,
		{ message: "Code", placeholder: "code" },
	]);
	expect(result).toEqual({ type: "manual", input: "" });
	expect(signals).toHaveLength(1);
	expect(signals[0]?.aborted).toBe(true);
});

it.each([false, true])(
	"a manual-prompt failure terminates login and aborts that prompt, callback=%s",
	async (withCallback) => {
		for (const failure of [new Error("prompt failed"), "prompt failed", "synchronous failure"]) {
			const server = withCallback
				? await startOAuthCallbackServer({
						providerName: "Manual",
						host: "127.0.0.1",
						port: 0,
						path: "/callback",
						complete: async (code) => code,
					})
				: undefined;
			const signals: AbortSignal[] = [];
			const interaction: ProviderAuthInteraction = {
				signal: new AbortController().signal,
				notify() {},
				prompt(prompt) {
					if (prompt.signal) signals.push(prompt.signal);
					if (failure === "synchronous failure") throw new Error("prompt failed");
					return Promise.reject(failure);
				},
			};
			try {
				await expect(
					waitForCallbackOrManualInput(interaction, server, { message: "Code", placeholder: "code" }),
				).rejects.toThrow("prompt failed");
				expect(signals).toHaveLength(1);
				expect(signals[0]?.aborted).toBe(true);
				if (server) expect((await fetch(`${server.redirectUri}?code=late`)).status).toBe(409);
			} finally {
				server?.close();
			}
		}
	},
);
