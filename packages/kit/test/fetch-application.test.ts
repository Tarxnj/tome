import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { Type } from "typebox";
import { it, expect, vi } from "vitest";
import { PluginHost, definePlugin } from "@tome/kit";
import { createFetchHandler, fetchObject, type FetchCall, HttpError } from "@tome/kit/http/fetch";
import { canSendError, objectRoute, fetchListener, listenHttp, closeHttp } from "@tome/kit/http";
import { bytes, ObjectUnavailable, defineObject, provideObject } from "@tome/kit/objects";

const counter = defineObject({
	name: "clicks",
	version: 1,
	key: Type.String(),
	view: Type.Integer(),
	methods: {
		click: { input: Type.Integer(), result: Type.Integer() },
		replace: { input: bytes(), result: Type.Integer() },
	},
});
function application() {
	let count = 0;
	const dispose = vi.fn();
	const clicks = provideObject<typeof counter, string>(counter, {
		allow: ({ principal }) => principal === "editor",
		open: ({ invalidate }) => ({
			read: () => count,
			methods: {
				replace: (input) => {
					count = input.byteLength;
					return count;
				},
				click: (add) => {
					count += add;
					invalidate();
					return count;
				},
			},
			close: dispose,
		}),
	});
	const action = fetchObject(clicks, { limit: 50 });
	const plugin = definePlugin<void, FetchCall<string>>({
		name: "counter",
		version: "1",
		start: () => ({
			async handle({ url, request, principal, respond }) {
				if (url.pathname === "/fail") throw Error("private failure");
				if (url.pathname === "/missing") throw new HttpError(404, "Missing item");
				if (url.pathname === "/forgot") return true;
				if (url.pathname === "/cookies") {
					const headers = new Headers();
					headers.append("set-cookie", "a=1");
					headers.append("set-cookie", "b=2");
					return respond(new Response(null, { status: 204, headers }));
				}
				if (url.pathname !== "/count") return false;
				return respond(await action(request, principal, "button", principal));
			},
		}),
	});
	const host = new PluginHost([plugin]);
	const onError = vi.fn();
	const authenticate = vi.fn((request: Request) => request.headers.get("authorization") ?? undefined);
	const fetch = createFetchHandler({
		authenticate,
		handle: (call) => host.handle(call),
		onError,
		wrap: async ({ url }, next) => {
			const response = await next();
			if (url.searchParams.has("double")) await next();
			return response;
		},
	});
	return { fetch, host, authenticate, onError, dispose, clicks };
}

it("serves authorized views and changes with a native Request in a worker", async () => {
	const { fetch, host, onError, dispose, authenticate } = application();
	await host.start();
	try {
		const send = (path = "/count", init?: RequestInit) =>
			fetch(new Request(`https://app.test${path}`, { headers: { authorization: "editor" }, ...init }));
		expect((await send("/count", { headers: { origin: "https://other.test" } })).status).toBe(403);
		expect(authenticate).not.toHaveBeenCalled();
		expect((await send("/count", { headers: {} })).status).toBe(401);
		expect((await send("/count", { headers: { authorization: "visitor" } })).status).toBe(403);
		expect(dispose).not.toHaveBeenCalled();
		expect((await send("/other")).status).toBe(404);
		expect(await (await send("/missing")).json()).toEqual({ error: "Missing item" });
		const snapshot = await send("/count?live=");
		expect(snapshot.headers.get("x-content-type-options")).toBe("nosniff");
		expect(await snapshot.json()).toMatchObject({ kind: "snapshot", value: 0 });
		expect(dispose).toHaveBeenCalledOnce();
		const post = (body: string) => send("/count", { method: "POST", body });
		expect((await post("x".repeat(51))).status).toBe(413);
		expect((await post("{")).status).toBe(400);
		expect((await post("{}")).status).toBe(400);
		const binary = await post(JSON.stringify({ method: "replace", input: [10, 20] }));
		expect(binary.status).toBe(400);
		expect(await binary.json()).toEqual({ error: "Use an object channel for binary methods." });
		expect((await post("")).status).toBe(400);
		expect((await send("/count", { method: "POST" })).status).toBe(400);
		expect((await send("/count", { method: "DELETE" })).status).toBe(405);
		expect(await (await post(JSON.stringify({ method: "click", input: 2 }))).json()).toBe(2);
		await expect((await send("/fail")).text()).resolves.not.toContain("private failure");
		expect((await send("/forgot")).status).toBe(500);
		expect(
			(await send("/count?double", { method: "POST", body: JSON.stringify({ method: "click", input: 1 }) })).status,
		).toBe(500);
		expect(await (await send()).json()).toBe(3);
		expect(onError).toHaveBeenCalledTimes(3);
	} finally {
		await host.close();
	}
});

it("runs the same handler on a loopback server and retains response headers", async () => {
	const { host, fetch: handler } = application();
	await host.start();
	const server = createServer();
	const port = await listenHttp(server);
	const origin = `http://127.0.0.1:${port}`;
	server.on("request", fetchListener(origin, handler));
	try {
		const headers = { authorization: "editor" };
		const cookies = await fetch(`${origin}/cookies`, { headers });
		expect(cookies.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
		const update = await fetch(`${origin}/count`, {
			headers,
			method: "POST",
			body: JSON.stringify({ method: "click", input: 4 }),
		});
		expect(update.status).toBe(200);
		expect((await fetch(`${origin}/count`, { headers, method: "POST", body: "x".repeat(65536) })).status).toBe(413);
		expect(await update.json()).toBe(4);
		expect(await (await fetch(`${origin}/count`, { headers })).json()).toBe(4);
		expect((await fetch(`${origin}//other-site/path`, { headers })).status).toBe(400);
	} finally {
		await closeHttp([server]);
		await host.close();
	}
});

it("fails invalid origins, unsupported methods and a failed dispatch without leaking the error", async () => {
	const broken = vi.fn(async () => {
		throw Error("not for the client");
	});
	for (const input of ["file:///pages", "https://app.test/path", "http://example/"])
		expect(() => fetchListener(input, broken)).toThrow(TypeError);
	const server = createServer();
	const port = await listenHttp(server);
	const origin = `http://127.0.0.1:${port}`;
	server.on("request", fetchListener(origin, broken));
	try {
		const { request } = await import("node:http");
		const status = await new Promise<number | undefined>((resolve, reject) => {
			request(origin, { method: "TRACE" }, (res) => {
				res.resume();
				resolve(res.statusCode);
			})
				.on("error", reject)
				.end();
		});
		expect(status).toBe(400);
		expect(broken).not.toHaveBeenCalled();
		const failed = await fetch(origin);
		expect(failed.status).toBe(500);
		expect(await failed.text()).toBe("");
		expect(broken).toHaveBeenCalledOnce();
	} finally {
		await closeHttp([server]);
	}
});

it("releases an unfinished request body on abort so the service can drain", async () => {
	const { fetch, host, dispose } = application();
	await host.start();
	const start = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
	const cancel = vi.fn(async () => {
		throw Error("source stopped");
	});
	const body = new ReadableStream<Uint8Array>({ pull: start.resolve, cancel }, { highWaterMark: 0 });
	const stop = new AbortController();
	const init: RequestInit & { duplex: "half" } = {
		headers: { authorization: "editor" },
		method: "POST",
		body,
		duplex: "half",
		signal: stop.signal,
	};
	const request = new Request("https://app.test/count", init);
	const reading = fetch(request);
	const stream = await start.promise;
	try {
		stop.abort(new Error("Caller left"));
		if (!cancel.mock.calls.length) stream.close();
		await expect(reading).rejects.toThrow("Caller left");
		expect(cancel).toHaveBeenCalledOnce();
		expect(request.body?.locked).toBe(false);
		expect(dispose).not.toHaveBeenCalled();
	} finally {
		await host.close();
	}
});

it("supports bare handlers, explicit caching and unavailable resources", async () => {
	const onError = vi.fn();
	const handler = createFetchHandler({
		authenticate: () => true,
		onError,
		handle({ url, respond }) {
			if (url.pathname === "/gone") throw new ObjectUnavailable();
			if (url.pathname === "/twice") respond(new Response("first"));
			return respond(new Response("done", { headers: { "cache-control": "private" } }));
		},
	});
	expect((await handler(new Request("https://app.test/"))).headers.get("cache-control")).toBe("private");
	expect((await handler(new Request("https://app.test/gone"))).status).toBe(403);
	expect((await handler(new Request("https://app.test/twice"))).status).toBe(500);
	expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "Duplicate response." }));
});
it("rejects invalid object limits and a disconnected host request before opening a service", async () => {
	const { clicks, dispose } = application();
	expect(() => fetchObject(clicks, { limit: -1 })).toThrow(RangeError);
	const route = objectRoute(clicks, { limit: 50 });
	const req = new IncomingMessage(new Socket()),
		res = new ServerResponse(req);
	res.destroy();
	expect(canSendError(res)).toBe(false);
	await expect(
		route({ req, res, url: new URL("http://localhost/count"), method: "GET" }, "editor", "button", "editor"),
	).rejects.toMatchObject({ name: "AbortError" });
	expect(dispose).not.toHaveBeenCalled();
	expect(res.listenerCount("close")).toBe(0);
	req.destroy();
});
it("rejects a missing path and forwards repeated fields on methodless server requests", async () => {
	const seen = Promise.withResolvers<Request>();
	const bridge = fetchListener("http://localhost", async (request) => {
		seen.resolve(request);
		return new Response(null);
	});
	const req = new IncomingMessage(new Socket());
	req.headers = { host: "localhost", "set-cookie": ["x=a", "y=b"] };
	Reflect.deleteProperty(req, "url");
	const missing = new ServerResponse(req);
	bridge(req, missing);
	expect(missing.statusCode).toBe(400);
	req.url = "/";
	const res = new ServerResponse(req);
	bridge(req, res);
	const forwarded = await seen.promise;
	expect(forwarded.method).toBe("GET");
	expect(forwarded.headers.getSetCookie()).toEqual(["x=a", "y=b"]);
	res.destroy();
	missing.destroy();
	req.destroy();
});
it("cancels an unused response stream if the handler fails after responding", async () => {
	const cancel = vi.fn(async () => {
		throw Error("response cancellation failed");
	});
	const onError = vi.fn();
	const handle = createFetchHandler({
		authenticate: () => true,
		onError,
		handle({ respond }) {
			respond(new Response(new ReadableStream({ cancel })));
			throw new Error("route abandoned");
		},
	});
	const result = await handle(new Request("https://app.test/"));
	expect(result.status).toBe(500);
	expect(cancel).toHaveBeenCalledOnce();
	expect(onError).toHaveBeenCalledOnce();
});
it("ends a partial reply without sending a second header when streaming fails", async () => {
	const server = createServer();
	const port = await listenHttp(server);
	const origin = `http://127.0.0.1:${port}`;
	const write = vi.spyOn(ServerResponse.prototype, "writeHead");
	server.on(
		"request",
		fetchListener(
			origin,
			async () =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.error(Error("body failed"));
						},
					}),
				),
		),
	);
	try {
		await expect(fetch(origin, { signal: AbortSignal.timeout(3000) }).then((r) => r.text())).rejects.toThrow();
		expect(write.mock.calls.map((call) => call[0])).toEqual([200]);
	} finally {
		write.mockRestore();
		await closeHttp([server]);
	}
});

it("releases both invalid replies and a late reply after cancellation", async () => {
	const abandoned = vi.fn(),
		second = vi.fn();
	const stop = new AbortController();
	const handler = createFetchHandler({
		authenticate: () => true,
		handle({ url, respond }) {
			respond(new Response(new ReadableStream({ cancel: abandoned })));
			if (url.pathname === "/double") return respond(new Response(new ReadableStream({ cancel: second })));
			stop.abort(new Error("request ended"));
			return true;
		},
	});
	expect((await handler(new Request("https://app.test/double"))).status).toBe(500);
	expect(abandoned).toHaveBeenCalledTimes(1);
	expect(second).toHaveBeenCalledTimes(1);
	await expect(handler(new Request("https://app.test/late", { signal: stop.signal }))).rejects.toThrow(
		"request ended",
	);
	expect(abandoned).toHaveBeenCalledTimes(2);
});

it("cancels a wrapper's independent reply if the request ends before delivery", async () => {
	const cancel = vi.fn();
	const stop = new AbortController();
	const cause = new Error("client disconnected");
	const handler = createFetchHandler({
		authenticate: () => true,
		handle: () => false,
		wrap() {
			stop.abort(cause);
			return new Response(new ReadableStream({ cancel }));
		},
	});
	await expect(handler(new Request("https://app.test/", { signal: stop.signal }))).rejects.toBe(cause);
	expect(cancel).toHaveBeenCalledWith(cause);
});

it("waits for an entered handler and cancels its unused stream when a wrapper supplies a reply", async () => {
	const release = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const cancelled = vi.fn();
	const route = createFetchHandler({
		authenticate: () => true,
		async handle({ respond }) {
			entered.resolve();
			await release.promise;
			return respond(new Response(new ReadableStream({ cancel: cancelled })));
		},
		wrap(_, next) {
			void next();
			return new Response("replacement");
		},
	});
	const settled = vi.fn();
	const response = route(new Request("https://app.test/")).then((outgoing) => {
		settled();
		return outgoing.text();
	});
	await entered.promise;
	try {
		await new Promise((done) => setImmediate(done));
		expect(settled).not.toHaveBeenCalled();
	} finally {
		release.resolve();
	}
	expect(await response).toBe("replacement");
	expect(cancelled).toHaveBeenCalledOnce();
});

it("preserves a reused response stream and strips successful and failed HEAD bodies", async () => {
	const route = createFetchHandler({
		authenticate: () => true,
		handle({ respond, url }) {
			return url.pathname === "/" && respond(new Response("body"));
		},
		async wrap(_, next) {
			const result = await next();
			return new Response(result.body);
		},
	});
	expect(await (await route(new Request("https://app.test/"))).text()).toBe("body");
	for (const [path, status] of [
		["/", 200],
		["/missing", 404],
	] as const) {
		const response = await route(new Request(`https://app.test${path}`, { method: "HEAD" }));
		expect(response.status).toBe(status);
		expect(response.body).toBeNull();
	}
});
