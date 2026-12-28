import { getEventListeners } from "node:events";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { startOAuthCallbackServer } from "../src/auth/oauth/callback-server.ts";

vi.mock("node:http", async (original) => {
	const http = await original<typeof import("node:http")>();
	return { ...http, createServer: vi.fn(http.createServer) };
});

it("an error after the callback listener opens rejects login and removes cancellation listeners", async () => {
	const signal = new AbortController().signal;
	const complete = vi.fn(async (code: string) => code);
	const callback = await startOAuthCallbackServer({
		providerName: "Local",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		signal,
		complete,
	});
	try {
		const server = vi.mocked(createServer).mock.results.at(-1)?.value;
		if (!server) throw new Error("No callback listener was created");
		const failure = new Error("Listener failed after opening");
		const rejected = expect(callback.wait()).rejects.toBe(failure);
		server.emit("error", failure);
		await rejected;
		expect(getEventListeners(signal, "abort")).toEqual([]);
		expect((await fetch(`${callback.redirectUri}?code=late`)).status).toBe(409);
		expect(complete).not.toHaveBeenCalled();
	} finally {
		callback.close();
	}
});

it("closes the response once when writing the callback page fails", async () => {
	const callback = await startOAuthCallbackServer({
		providerName: "Local",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		complete: async (code) => code,
	});
	try {
		const server = vi.mocked(createServer).mock.results.at(-1)?.value;
		if (!server) throw new Error("Missing listener");
		const destroy = vi.fn();
		const writeHead = vi.fn(() => {
			throw new Error("socket closed");
		});
		server.emit("request", { url: "/unknown", method: "GET" }, { writeHead, destroy });
		expect(destroy).toHaveBeenCalledOnce();
		expect(writeHead).toHaveBeenCalledOnce();
		expect((await fetch(`${callback.redirectUri}?code=still-open`)).ok).toBe(true);
		expect(await callback.wait()).toBe("still-open");
	} finally {
		callback.close();
	}
});

it("a late exchange after cancellation never claims success in the browser", async () => {
	const signal = new AbortController();
	const entered = Promise.withResolvers<void>();
	const exchange = Promise.withResolvers<string>();
	const callback = await startOAuthCallbackServer({
		providerName: "Local",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		signal: signal.signal,
		complete: () => {
			entered.resolve();
			return exchange.promise;
		},
	});
	try {
		const page = fetch(`${callback.redirectUri}?code=late`);
		await entered.promise;
		signal.abort();
		await expect(callback.wait()).rejects.toThrow("Login cancelled");
		exchange.resolve("token");
		expect((await page).status).toBe(409);
	} finally {
		callback.close();
	}
});
it("ignores closed requests and treats unrecognized denial text as private", async () => {
	const complete = vi.fn(async () => true);
	const callback = await startOAuthCallbackServer({
		providerName: "Local",
		host: "127.0.0.1",
		port: 0,
		path: "/callback",
		complete,
	});
	try {
		const server = vi.mocked(createServer).mock.results.at(-1)?.value;
		if (!server) throw new Error("Missing callback listener");
		const writeHead = vi.fn();
		server.emit("request", { method: "GET" }, { writeHead, end: vi.fn() });
		expect(writeHead).toHaveBeenCalledWith(404, expect.anything());
		const destroy = vi.fn();
		server.emit("request", { method: "GET", url: "http://[" }, { destroyed: true, destroy });
		expect(destroy).not.toHaveBeenCalled();
		const response = await fetch(`${callback.redirectUri}?error=private-provider-message`);
		expect(response.status).toBe(400);
		expect(await response.text()).not.toContain("private-provider-message");
		await expect(callback.wait()).rejects.toThrow("Sign-in was declined");
		expect(complete).not.toHaveBeenCalled();
	} finally {
		callback.close();
	}
});

it.each([
	["0.0.0.0", "127.0.0.1"],
	["::", "[::1]"],
])("a wildcard listener advertises only a loopback redirect for %s", async (host, hostname) => {
	const http = await vi.importActual<typeof import("node:http")>("node:http");
	vi.mocked(createServer).mockImplementationOnce((...args: Parameters<typeof http.createServer>) => {
		const server = http.createServer(...args);
		const listen = server.listen.bind(server);
		vi.spyOn(server, "listen").mockImplementation((...args) =>
			Reflect.apply(listen, server, [0, "127.0.0.1", args.at(-1)]),
		);
		return server;
	});
	const callback = await startOAuthCallbackServer({
		providerName: "Local",
		host,
		port: 0,
		path: "/callback",
		complete: async () => true,
	});
	try {
		expect(new URL(callback.redirectUri).hostname).toBe(hostname);
	} finally {
		callback.close();
	}
});
