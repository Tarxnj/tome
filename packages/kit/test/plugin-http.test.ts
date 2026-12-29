import { expect, it, vi } from "vitest";
import { Type } from "typebox";
import { PluginHost } from "@tome/kit/host";
import { definePlugin } from "@tome/kit/plugins";
import {
	createPluginSocketHandler,
	PluginHttpRouter,
	defineHttpRoute,
	type HttpMiddleware,
	type AuthenticatedHttpCall,
} from "@tome/kit/http/plugins";

const actor = Type.String({ minLength: 1 });
const origin = "https://app.example";
const request = (path: string, init?: RequestInit) => new Request(origin + path, init);
const authenticate = (input: Request) => (input.headers.get("authorization") === "Bearer user" ? "user" : undefined);

it("composes public and authenticated routes with middleware in explicit phases", async () => {
	const calls: string[] = [];
	const wrap =
		<Call extends { request: Request }>(name: string) =>
		async (_call: Call, next: () => Promise<Response>) => {
			calls.push(`enter ${name}`);
			const response = await next();
			calls.push(`leave ${name}`);
			return response;
		};
	const service = definePlugin<void, never, never, Record<string, unknown>, string>({
		name: "profile",
		version: "1",
		start: () => ({
			http: {
				before: [wrap("plugin")],
				authenticated: [wrap("authenticated plugin")],
				routes: [
					defineHttpRoute<string>({
						id: "health",
						method: "GET",
						path: "/health",
						access: "public",
						handle: () => new Response("up"),
					}),
					defineHttpRoute<string>({
						id: "profile",
						method: "GET",
						path: "/people/:id",
						access: "authenticated",
						middleware: [wrap("route")],
						handle: ({ principal, params }) => new Response(`${principal}:${params.id}`),
					}),
				],
			},
		}),
	});
	// Inferred principal and request types remain independent.
	const app = new PluginHost([service]);
	const fetch = app.http({ origin, authenticate, before: [wrap("app")], authenticated: [wrap("authenticated app")] });
	await app.start();
	try {
		expect(await (await fetch(request("/health"))).text()).toBe("up");
		expect(calls).toEqual(["enter app", "enter plugin", "leave plugin", "leave app"]);
		calls.length = 0;
		expect((await fetch(request("/people/a"))).status).toBe(401);
		expect(calls).toEqual(["enter app", "enter plugin"]);
		calls.length = 0;
		const reply = await fetch(request("/people/alice", { headers: { authorization: "Bearer user" } }));
		expect(await reply.text()).toBe("user:alice");
		expect(calls).toEqual([
			"enter app",
			"enter plugin",
			"enter authenticated app",
			"enter authenticated plugin",
			"enter route",
			"leave route",
			"leave authenticated plugin",
			"leave authenticated app",
			"leave plugin",
			"leave app",
		]);
		expect(reply.headers.get("x-content-type-options")).toBe("nosniff");
		expect(reply.headers.get("cache-control")).toBe("no-store");
		expect((await fetch(request("/people/a", { method: "POST" }))).headers.get("allow")).toBe("GET");
		expect((await fetch(request("/absent"))).status).toBe(404);
	} finally {
		await app.close();
	}
});

it("rejects hosts and browser origins before auth, and admits only explicitly permitted cross-origin headers", async () => {
	const auth = vi.fn(authenticate);
	const action = vi.fn(() => new Response("accepted", { headers: { "access-control-allow-origin": "*" } }));
	const plugin = definePlugin<void, never, never, Record<string, unknown>, string>({
		name: "api",
		version: "1",
		start: () => ({
			http: {
				routes: [
					defineHttpRoute<string>({
						id: "submit",
						path: "/submit",
						method: "POST",
						access: "authenticated",
						crossOrigin: { origins: ["https://client.example"], headers: ["authorization"], credentials: true },
						handle: action,
					}),
				],
			},
		}),
	});
	const host = new PluginHost([plugin]);
	await host.start();
	const fetch = host.http({ origin, authenticate: auth });
	try {
		for (const input of [
			new Request("https://evil.example/submit", { method: "POST" }),
			request("/submit", { method: "POST", headers: { host: "evil.example" } }),
			request("/submit", { method: "POST", headers: { origin: "https://evil.example" } }),
			request("/submit", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }),
		])
			expect((await fetch(input)).status).toBe(403);
		expect(auth).not.toHaveBeenCalled();
		const preflight = await fetch(
			request("/submit", {
				method: "OPTIONS",
				headers: {
					origin: "https://client.example",
					"access-control-request-method": "POST",
					"access-control-request-headers": "Authorization",
				},
			}),
		);
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("access-control-allow-origin")).toBe("https://client.example");
		expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");
		expect(preflight.headers.get("access-control-allow-headers")).toBe("authorization");
		expect(auth).not.toHaveBeenCalled();
		expect(
			(
				await fetch(
					request("/submit", {
						method: "OPTIONS",
						headers: {
							origin: "https://client.example",
							"access-control-request-method": "POST",
							"access-control-request-headers": "X-Other",
						},
					}),
				)
			).status,
		).toBe(403);
		const denied = await fetch(request("/submit", { method: "POST", headers: { origin: "https://client.example" } }));
		expect(denied.status).toBe(401);
		expect(denied.headers.get("access-control-allow-origin")).toBe("https://client.example");
		const accepted = await fetch(
			request("/submit", {
				method: "POST",
				headers: { origin: "https://client.example", authorization: "Bearer user" },
			}),
		);
		expect(accepted.status).toBe(200);
		expect(accepted.headers.get("access-control-allow-origin")).toBe("https://client.example");
		expect(action).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});

it("publishes route changes atomically, rejects overlaps and drains a request through its middleware", async () => {
	const finish = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const closed: string[] = [];
	const service = (version: string) =>
		definePlugin<void, never, never, Record<string, unknown>, string>({
			name: "api",
			version,
			reload: "live",
			start: () => ({
				http: {
					routes: [
						defineHttpRoute<string>({
							id: "data",
							method: "GET",
							path: "/data",
							access: "public",
							handle: async () => {
								if (version === "1") {
									entered.resolve();
									await finish.promise;
								}
								return new Response(version);
							},
						}),
					],
				},
				close: () => {
					closed.push(version);
				},
			}),
		});
	const host = new PluginHost([service("1")]);
	await host.start();
	const fetch = host.http({ origin, authenticate });
	const held = fetch(request("/data"));
	await entered.promise;
	const changing = host.reload(service("2"));
	await expect.poll(() => host.status("api")?.revision).toBe(2);
	expect(await (await fetch(request("/data"))).text()).toBe("2");
	expect(closed).toEqual([]);
	finish.resolve();
	expect(await (await held).text()).toBe("1");
	await changing;
	expect(closed).toEqual(["1"]);
	const conflict = definePlugin<void, never, never, Record<string, unknown>, string>({
		name: "other",
		version: "1",
		start: () => ({
			http: {
				routes: [
					defineHttpRoute<string>({
						id: "ambiguous",
						method: "GET",
						path: "/:anything",
						access: "public",
						handle: () => new Response("other"),
					}),
				],
			},
		}),
	});
	const publish = vi.fn();
	await expect(host.setEnabled(conflict, true, publish)).rejects.toThrow(TypeError);
	expect(publish).not.toHaveBeenCalled();
	await expect(host.reload({ ...service("3"), start: () => ({ http: JSON.parse("null") }) })).rejects.toThrow(
		TypeError,
	);
	expect(await (await fetch(request("/data"))).text()).toBe("2");
	await host.close();
	expect((await fetch(request("/data"))).status).toBe(404);
});

it("enforces single-use middleware continuations and cancels a response discarded on failure", async () => {
	const cancelled = vi.fn();
	let resume: (() => Promise<Response>) | undefined;
	const middleware: HttpMiddleware<AuthenticatedHttpCall<string>> = async (_call, next) => {
		resume = next;
		await next();
		await next();
		return new Response("unreachable");
	};
	const host = new PluginHost([
		definePlugin<void, never, never, Record<string, unknown>, string>({
			name: "api",
			version: "1",
			start: () => ({
				http: {
					routes: [
						defineHttpRoute<string>({
							id: "data",
							method: "GET",
							path: "/data",
							access: "authenticated",
							middleware: [middleware],
							handle: () => new Response(new ReadableStream({ cancel: cancelled })),
						}),
					],
				},
			}),
		}),
	]);
	await host.start();
	try {
		const onError = vi.fn();
		const broken = host.http({ origin, authenticate, onError, before: [() => JSON.parse("null")] });
		expect((await broken(request("/data"))).status).toBe(500);
		expect(onError).toHaveBeenCalledWith(expect.any(TypeError));
		expect(cancelled).not.toHaveBeenCalled();
		const failed = await host.http({ origin, authenticate })(
			request("/data", { headers: { authorization: "Bearer user" } }),
		);
		expect(failed.status).toBe(500);
		expect(cancelled).toHaveBeenCalledOnce();
		if (!resume) throw new Error("Missing continuation.");
		await expect(resume()).rejects.toThrow();
	} finally {
		await host.close();
	}
});

it("rejects malformed paths, invalid route declarations and disallowed methods without publishing", async () => {
	const route = defineHttpRoute<string>({
		id: "entry",
		path: "/items/:id",
		method: "GET",
		access: "public",
		handle: () => new Response("ok"),
	});
	const service = definePlugin<void, never, never, Record<string, unknown>, string>({
		name: "api",
		version: "1",
		start: () => ({ http: { routes: [route] } }),
	});
	const host = new PluginHost([service]);
	await host.start();
	try {
		const fetch = host.http({ origin, authenticate });
		for (const path of ["/items/%FF", "/items/a%2Fb", "/items/a%00b"])
			expect((await fetch(request(path))).status).toBe(400);
		for (const bad of [
			{ ...route, id: JSON.parse("null"), path: "/other" },
			{ ...route, middleware: Array(1), path: "/sparse" },
			{ ...route, crossOrigin: { origins: [origin], headers: [JSON.parse("null")] }, path: "/header" },
			{ ...route, crossOrigin: { origins: Array(1) }, path: "/origin" },
			{ ...route, path: "/items/:id/:id" },
			{ ...route, method: "TRACE" },
			{ ...route, crossOrigin: { origins: ["*"] } },
		]) {
			await expect(
				host.setEnabled(
					{ ...service, name: "candidate", start: () => ({ http: { routes: [bad] } }) },
					true,
					() => {},
				),
			).rejects.toThrow(TypeError);
		}
		expect(() => host.http({ origin: "https://app.example/path", authenticate })).toThrow(TypeError);
		expect(() => host.http({ origin, authenticate, before: Array(1) })).toThrow(TypeError);
		const socket = { id: "feed", path: "/feed/:id", open() {} };
		for (const bad of [
			{ sockets: Array(1) },
			{ sockets: [{ ...socket, authorize: JSON.parse("null") }] },
			{ sockets: [socket, { ...socket, id: "latest", path: "/feed/latest" }] },
			{ sockets: [{ ...socket, id: route.id }] },
			{ authenticate: JSON.parse("false") },
			{ responseHeaders: JSON.parse("[]") },
		]) {
			await expect(
				host.setEnabled(
					{
						...service,
						name: "candidate",
						start: () => ({ http: { routes: [{ ...route, path: "/other" }], ...bad } }),
					},
					true,
					() => {},
				),
			).rejects.toThrow(TypeError);
			expect((await fetch(request("/other"))).status).toBe(404);
		}
	} finally {
		await host.close();
	}
});

it("drains an entered route and discards its body when a wrapper returns a replacement early", async () => {
	const entered = Promise.withResolvers<void>();
	const complete = Promise.withResolvers<void>();
	const cleaned = vi.fn(),
		cancelled = vi.fn();
	const plugin = definePlugin({
		name: "status",
		version: "1",
		start() {
			return {
				http: {
					routes: [
						defineHttpRoute({
							id: "status",
							path: "/status",
							access: "public",
							method: "GET",
							middleware: [
								(_, next) => {
									void next();
									return new Response("cached");
								},
							],
							handle: async () => {
								entered.resolve();
								await complete.promise;
								return new Response(new ReadableStream({ cancel: cancelled }));
							},
						}),
					],
				},
				close: cleaned,
			};
		},
	});
	const host = new PluginHost([plugin]);
	await host.start();
	const reply = host.http({ origin, authenticate })(request("/status"));
	await entered.promise;
	const closing = host.close();
	try {
		await new Promise((resolve) => setImmediate(resolve));
		expect(cleaned).not.toHaveBeenCalled();
	} finally {
		complete.resolve();
		await closing;
	}
	expect(await (await reply).text()).toBe("cached");
	expect(cancelled).toHaveBeenCalledOnce();
	expect(cleaned).toHaveBeenCalledOnce();
});

it("denies cross-site cookie requests unless the route explicitly admits credentials", async () => {
	const handle = vi.fn(() => new Response("ok"));
	const api = definePlugin({
		name: "test",
		version: "1",
		start() {
			return {
				http: {
					routes: [
						defineHttpRoute({
							id: "keep",
							method: "POST",
							path: "/keep",
							access: "authenticated",
							crossOrigin: { origins: ["https://guest.example"] },
							handle,
						}),
					],
				},
			};
		},
	});
	const host = new PluginHost([api]);
	await host.start();
	try {
		const fetch = host.http({ origin, authenticate: () => ({ id: "me" }) });
		const reply = await fetch(
			request("/keep", { method: "POST", headers: { origin: "https://guest.example", cookie: "session=private" } }),
		);
		expect(reply.status).toBe(403);
		expect(handle).not.toHaveBeenCalled();
	} finally {
		await host.close();
	}
});

it("lets the host select live authenticators and keeps its response headers authoritative", async () => {
	const declined = vi.fn<() => unknown>(() => undefined);
	const login = (version: string) =>
		definePlugin<void, never, never, Record<string, unknown>, string>({
			name: "identity",
			version,
			reload: "live",
			start: () => ({ http: { routes: [], authenticate: () => version } }),
		});
	const api = definePlugin<void, never, never, Record<string, unknown>, string>({
		name: "reports",
		version: "1",
		start: () => ({
			http: {
				authenticate: declined,
				responseHeaders: ({ route }, status) => ({
					"x-route": `${route}-${status}`,
					"x-owner": "plugin",
					"set-cookie": "view=compact; Path=/me",
					vary: "Accept",
					"content-length": "7000",
					connection: "upgrade",
					"x-frame-options": "ALLOWALL",
					"access-control-allow-origin": "*",
				}),
				routes: [
					{
						id: "me",
						method: "GET",
						path: "/me",
						access: "authenticated",
						handle: ({ principal }) => new Response(principal, { status: 202 }),
					},
				],
			},
		}),
	});
	const app = new PluginHost([login("one"), api]);
	const denied = app.http({ origin, authenticate: () => undefined });
	const allow = app.http({
		origin,
		authenticate: (_, use) => use(actor, "reports", "identity"),
		responseHeaders: (_, status) => ({
			"x-owner": "host",
			"x-result": String(status),
			"set-cookie": "language=fr; Path=/",
			vary: "Accept-Language",
		}),
	});
	await app.start();
	try {
		expect((await denied(request("/me"))).status).toBe(401);
		expect(declined).not.toHaveBeenCalled();
		const first = await allow(request("/me"));
		expect(first.headers.get("x-route")).toBe("me-202");
		expect(first.headers.get("x-owner")).toBe("host");
		expect(first.headers.getSetCookie()).toEqual(["view=compact; Path=/me", "language=fr; Path=/"]);
		expect(first.headers.get("vary")).toBe("Accept, Accept-Language");
		expect(first.headers.get("x-frame-options")).toBe("DENY");
		expect(first.headers.has("access-control-allow-origin")).toBe(false);
		expect(first.headers.has("content-length")).toBe(false);
		expect(first.headers.has("connection")).toBe(false);
		expect(await first.text()).toBe("one");
		expect(declined).toHaveBeenCalledOnce();
		declined.mockImplementationOnce(() => ({ id: "other-kind" }));
		expect((await allow(request("/me"))).status).toBe(401);
		declined.mockImplementationOnce(() => {
			throw new Error("identity unavailable");
		});
		expect((await allow(request("/me"))).status).toBe(500);
		await app.reload(login("two"));
		expect(await (await allow(request("/me"))).text()).toBe("two");
		expect((await allow(request("/unknown"))).headers.get("x-result")).toBe("404");
		await app.setEnabled(login("two"), false, () => {});
		expect((await allow(request("/me"))).status).toBe(401);
	} finally {
		await app.close();
	}
});

it("authorizes WebSocket paths before upgrade and disconnects the old service on reload", async () => {
	const opened = Promise.withResolvers<void>();
	const closed: string[] = [];
	const service = (version: string) =>
		definePlugin<void, never, never, Record<string, unknown>, string>({
			name: "feeds",
			version,
			reload: "live",
			start: () => ({
				http: {
					routes: [],
					authenticate: () => version,
					sockets: [
						{
							id: "feed",
							path: "/news/:id",
							authorize: ({ params }) => params.id !== "private",
							open({ socket, principal, params, signal }) {
								socket.send(`${principal}-${params.id}`);
								opened.resolve();
								return () => {
									if (signal.aborted) closed.push("socket");
								};
							},
						},
					],
				},
				close: () => {
					closed.push(version);
				},
			}),
		});
	const socket = {
		readyState: 1,
		bufferedAmount: 0,
		send: vi.fn(),
		close: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	};
	const accept = vi.fn(() => socket);
	const app = new PluginHost([service("one")]);
	await app.start();
	try {
		const handle = app.webSocket({ origin, authenticate: (_, use) => use(actor, "feeds") });
		const deny = app.webSocket({ origin, authenticate: () => undefined });
		const incorrect = app.webSocket({ origin, authenticate: (_, use) => use(Type.Literal("reader"), "feeds") });
		expect((await incorrect(request("/news/latest"), accept))?.status).toBe(401);
		expect((await deny(request("/news/latest"), accept))?.status).toBe(401);
		expect(
			(await handle(request("/news/latest", { headers: { origin: "https://other.example" } }), accept))?.status,
		).toBe(403);
		expect((await handle(request("/news/private"), accept))?.status).toBe(403);
		expect((await handle(request("/other"), accept))?.status).toBe(404);
		expect((await handle(request("/news/%2f"), accept))?.status).toBe(400);
		expect(accept).not.toHaveBeenCalled();
		const active = handle(request("/news/public"), accept);
		await opened.promise;
		expect(socket.send).toHaveBeenCalledWith("one-public");
		await app.reload(service("two"));
		await expect(active).resolves.toBeUndefined();
		expect(socket.close).toHaveBeenCalledOnce();
		expect(closed).toEqual(["socket", "one"]);
	} finally {
		await app.close();
	}
});

it("releases the body when a plugin or host header callback fails", async () => {
	const cancel = vi.fn();
	const failure = new Error("header failure");
	const onError = vi.fn();
	const api = definePlugin({
		name: "reports",
		version: "1",
		start: () => ({
			http: {
				responseHeaders({ params }) {
					if (params.id === "plugin") throw failure;
					return { "x-report": "done" };
				},
				routes: [
					{
						id: "read",
						method: "GET",
						path: "/report/:id",
						access: "public",
						handle: () => new Response(new ReadableStream({ cancel })),
					},
				],
			},
		}),
	});
	const app = new PluginHost([api]);
	const fetch = app.http({
		origin,
		authenticate,
		onError,
		responseHeaders(input) {
			if (input.url.endsWith("/host")) throw failure;
			return { "x-owner": "host" };
		},
	});
	await app.start();
	try {
		for (const who of ["plugin", "host"]) {
			const reply = await fetch(request(`/report/${who}`));
			expect(reply.status).toBe(500);
			expect(reply.headers.get("x-report")).toBeNull();
			expect(reply.headers.get("x-frame-options")).toBe("DENY");
			expect(await reply.text()).not.toContain(failure.message);
		}
		expect(cancel).toHaveBeenCalledTimes(2);
		expect(onError).toHaveBeenCalledTimes(2);
		const caller = new AbortController();
		const abort = new Error("view closed");
		const interrupted = app.http({
			origin,
			authenticate,
			onError,
			responseHeaders() {
				caller.abort(abort);
				return { "x-report": "late" };
			},
		});
		await expect(interrupted(request("/report/closing", { signal: caller.signal }))).rejects.toBe(abort);
		expect(cancel).toHaveBeenCalledTimes(3);
		expect(onError).toHaveBeenCalledTimes(2);
	} finally {
		await app.close();
	}
});

it("withdraws a pending socket authorization on reload and closes a failed upgrade handler", async () => {
	const entered = Promise.withResolvers<void>();
	const failure = new Error("stream failed");
	const onError = vi.fn();
	const open = vi.fn(() => {
		throw failure;
	});
	const service = (version: string) =>
		definePlugin({
			name: "feed",
			version,
			reload: "live",
			start: () => ({
				http: {
					routes: [],
					sockets: [
						{
							id: "events",
							path: "/events",
							open,
							authorize: async ({ signal }) => {
								if (version === "one") {
									entered.resolve();
									await new Promise<void>((resolve) =>
										signal.addEventListener("abort", () => resolve(), { once: true }),
									);
								}
								return true;
							},
						},
					],
				},
			}),
		});
	const app = new PluginHost([service("one")]);
	await app.start();
	const close = vi.fn();
	const accept = vi.fn(() => ({
		readyState: 1,
		bufferedAmount: 0,
		send: vi.fn(),
		close,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}));
	const handle = app.webSocket({ origin, authenticate: () => "user", onError });
	try {
		const pending = handle(request("/events"), accept);
		await entered.promise;
		await app.reload(service("two"));
		expect((await pending)?.status).toBe(503);
		expect(accept).not.toHaveBeenCalled();
		const handshake = new Error("transport unavailable");
		const failed = await handle(request("/events"), () => {
			throw handshake;
		});
		expect(failed?.status).toBe(500);
		expect(await failed?.json()).toEqual({ error: "Request failed." });
		expect(onError).toHaveBeenCalledWith(handshake);
		expect(open).not.toHaveBeenCalled();
		await expect(handle(request("/events"), accept)).resolves.toBeUndefined();
		expect(open).toHaveBeenCalledOnce();
		expect(close).toHaveBeenCalledOnce();
		expect(onError).toHaveBeenCalledWith(failure);
	} finally {
		await app.close();
	}
});

it("cancels a socket credential check if its route retires before the handshake", async () => {
	const lifetime = new AbortController();
	const checking = Promise.withResolvers<AbortSignal>();
	const release = Promise.withResolvers<void>();
	const selection = new PluginHttpRouter<string>([
		{
			plugin: "feed",
			revision: 1,
			signal: lifetime.signal,
			invoke: (use) => use(),
			http: {
				routes: [],
				authenticate: async ({ signal }) => {
					checking.resolve(signal);
					await release.promise;
					return "reader";
				},
				sockets: [{ id: "feed", path: "/feed", open() {} }],
			},
		},
	]);
	const handle = createPluginSocketHandler({ origin, authenticate: (_, use) => use(actor, "feed") }, selection);
	const accept = vi.fn(() => {
		throw new Error("Unexpected upgrade.");
	});
	const pending = handle(request("/feed"), accept);
	const signal = await checking.promise;
	lifetime.abort();
	release.resolve();
	expect((await pending)?.status).toBe(503);
	expect(signal.aborted).toBe(true);
	expect(accept).not.toHaveBeenCalled();
});
