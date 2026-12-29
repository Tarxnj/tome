import { setImmediate as nextTurn } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { createClient, connectSocket, ResponseError } from "@tome/kit/client";
import { decodeEvent, successResponse } from "@tome/kit/protocol";
import { createHostFixture } from "@tome/kit/testing";
import { expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";

it("uses the application credential only for this origin and never retries a rejected write", async () => {
	expect(() => createClient({ origin: "file:///tmp/" })).toThrow(/origin/);
	let requests = 0;
	const fixture = await createHostFixture(
		async ({ host, port, dataDir }) => {
			const server = createServer((request, response) => {
				requests++;
				if (request.headers["x-test"] !== "editor") {
					response.writeHead(401).end('{"error":"Sign in"}');
					return;
				}
				if (request.url === "/empty") response.writeHead(204).end();
				else if (request.url === "/redirect") response.writeHead(302, { location: "/" }).end();
				else if (request.url === "/broken") response.end("{");
				else if (request.url === "/failed") response.writeHead(500).end("Unavailable");
				else if (request.url === "/busy") response.writeHead(503).end('{"retryAfter":5}');
				else response.end(JSON.stringify({ ok: request.url !== "/missing" }));
			});
			server.listen(port, host);
			await once(server, "listening");
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("Missing test port");
			return {
				url: `http://${host}:${address.port}`,
				dataDir,
				async close() {
					const closed = once(server, "close");
					server.close();
					await closed;
				},
			};
		},
		(_, headers) => headers.set("x-test", "editor"),
	);
	const { url, dataDir } = fixture.host;
	let signedIn = false;
	const client = createClient({
		origin: url,
		authorize(headers) {
			if (signedIn) headers.set("x-test", "editor");
		},
		unauthorized() {
			signedIn = true;
		},
	});
	try {
		await expect(client.requestJson("/", { method: "POST", body: "{}" })).rejects.toThrow("Sign in");
		expect(requests).toBe(1);
		await expect(client.requestData(successResponse, "/")).resolves.toEqual({ ok: true });
		await expect(client.requestData(successResponse, "/missing")).rejects.toThrow(/Invalid/);
		await expect(client.requestJson("/broken")).rejects.toThrow(/Invalid/);
		const failed = client.requestJson("/failed");
		await expect(failed).rejects.toBeInstanceOf(ResponseError);
		await expect(failed).rejects.toMatchObject({ status: 500, message: "Unavailable" });
		await expect(client.requestJson("/busy")).rejects.toMatchObject({ status: 503, message: "Request failed (503)" });
		await expect(client.requestJson("/empty")).resolves.toBeUndefined();
		await expect(client.requestJson("/redirect")).rejects.toThrow();
		for (const path of [
			"https://example.invalid",
			"//example.invalid",
			"/\\example.invalid",
			"/\n/example.invalid",
		]) {
			await expect(client.requestJson(path)).rejects.toThrow(/path/);
			expect(() => fixture.request(path)).toThrow(/test host/);
		}
		expect((await fixture.request("/redirect")).status).toBe(302);
		expect(existsSync(dataDir)).toBe(true);
	} finally {
		await Promise.all([fixture.dispose(), fixture.dispose()]);
	}
	expect(existsSync(dataDir)).toBe(false);
});

it("reopens a real socket, ignores invalid events and stops retrying after disposal", async () => {
	const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(sockets, "listening");
	const address = sockets.address();
	if (!address || typeof address === "string") throw new Error("Missing port");
	let connections = 0;
	sockets.on("connection", (peer) => {
		connections++;
		if (connections === 1) peer.close();
		else {
			peer.send("malformed");
			peer.send('{"ok":false}');
			peer.send('{"ok":true}');
		}
	});
	const received = Promise.withResolvers<void>();
	const opened: boolean[] = [];
	const disconnected = vi.fn();
	const close = connectSocket(
		(refresh) => {
			expect(refresh).toBe(connections !== 0);
			return new WebSocket(`ws://127.0.0.1:${address.port}`);
		},
		{
			opened(_, again) {
				opened.push(again);
			},
			disconnected,
			message(event) {
				if (decodeEvent(successResponse, event.data)) received.resolve();
			},
		},
	);
	try {
		await received.promise;
		expect(opened).toEqual([false, true]);
		expect(disconnected).toHaveBeenCalledTimes(1);
		expect(decodeEvent(successResponse, null)).toBeUndefined();
	} finally {
		close();
		const closed = once(sockets, "close");
		sockets.close();
		await closed;
	}
	expect(disconnected).toHaveBeenCalledTimes(1);
}, 5000);

it("cancels a scheduled retry and removes the test directory after a failed start", async () => {
	let path = "";
	await expect(
		createHostFixture(async ({ dataDir }) => {
			path = dataDir;
			throw new Error("No service");
		}),
	).rejects.toThrow("No service");
	expect(existsSync(path)).toBe(false);
	vi.useFakeTimers();
	try {
		const open = vi.fn().mockRejectedValue(new Error("No session"));
		const disconnected = vi.fn();
		const close = connectSocket(open, { opened: vi.fn(), message: vi.fn(), disconnected });
		await vi.advanceTimersByTimeAsync(400);
		close();
		await vi.advanceTimersByTimeAsync(8000);
		expect(open).toHaveBeenCalledTimes(2);
		expect(disconnected).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

it("rejects numeric overflow in a successful response before publishing the data", async () => {
	const client = createClient({ fetch: async () => new Response('{"value":1e900}') });
	await expect(client.requestJson("/")).rejects.toThrow(/Invalid response/);
});

it.each(["closed", "closing"])("recovers when an asynchronous factory returns a %s socket", async (state) => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing port");
	if (state === "closing") server.once("connection", (peer) => peer.pause());
	const seen: string[] = [];
	const close = connectSocket(
		async (retry) => {
			const socket = new WebSocket(`ws://127.0.0.1:${address.port}`);
			await once(socket, "open");
			if (!retry) {
				socket.close();
				if (state === "closed") await once(socket, "close");
			}
			return socket;
		},
		{
			opened: (_socket, again) => seen.push(again ? "reconnected" : "initial"),
			message() {},
			disconnected: () => seen.push("lost"),
		},
	);
	try {
		await expect.poll(() => seen, { timeout: 3000 }).toEqual(["lost", "reconnected"]);
	} finally {
		close();
		for (const peer of server.clients) peer.terminate();
		await new Promise<void>((done) => server.close(() => done()));
	}
});

it("ends an interrupted request during authorization without sending it later", async () => {
	const gate = Promise.withResolvers<void>();
	const authorize = vi.fn(() => gate.promise);
	const send = vi.fn(async () => new Response("{}"));
	const client = createClient({ authorize, fetch: send });
	const controller = new AbortController();
	const operation = client.requestJson("/save", { method: "POST", signal: controller.signal });
	controller.abort(new Error("cancelled"));
	try {
		await expect(Promise.race([operation, nextTurn()])).rejects.toBe(controller.signal.reason);
		await expect(client.requestJson("/save", { signal: controller.signal })).rejects.toBe(controller.signal.reason);
	} finally {
		gate.resolve();
		await nextTurn();
	}
	expect(send).not.toHaveBeenCalled();
	expect(authorize).toHaveBeenCalledTimes(1);
});

it("ignores a late unauthorized reply after the caller cancelled", async () => {
	const waiting = Promise.withResolvers<void>();
	const reply = Promise.withResolvers<Response>();
	const unauthorized = vi.fn();
	const client = createClient({
		unauthorized,
		fetch: async () => {
			waiting.resolve();
			return reply.promise;
		},
	});
	const cancel = new AbortController();
	const reading = client.requestJson("/private", { signal: cancel.signal });
	await waiting.promise;
	cancel.abort();
	const discard = vi.fn(async () => {
		throw Error("body closed");
	});
	reply.resolve(new Response(new ReadableStream({ cancel: discard }), { status: 401 }));
	await expect(reading).rejects.toBe(cancel.signal.reason);
	await nextTurn();
	expect(discard).toHaveBeenCalledWith(cancel.signal.reason);
	expect(unauthorized).not.toHaveBeenCalled();
});

it("retries with fresh credentials if the HTTP upgrade never finishes", async () => {
	const server = createServer();
	const upgrade = once(server, "upgrade");
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing port");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const disconnected = vi.fn();
	const opened = vi.fn();
	const attempts: boolean[] = [];
	const close = connectSocket(
		(retry) => {
			attempts.push(retry);
			if (!retry) return new WebSocket(`ws://127.0.0.1:${address.port}`);
			return undefined;
		},
		{ opened, disconnected, message: vi.fn() },
	);
	try {
		await upgrade;
		await vi.advanceTimersByTimeAsync(25_000);
		expect(disconnected).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(400);
		expect(attempts).toEqual([false, true]);
		expect(opened).not.toHaveBeenCalled();
		close();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(attempts).toHaveLength(2);
	} finally {
		close();
		vi.useRealTimers();
		const [, peer] = await upgrade;
		peer.destroy();
		server.close();
	}
}, 5000);

it.each(["", '{"error":""}', "{}"])(
	"uses the HTTP status when a failed response has no useful message %j",
	async (body) => {
		vi.stubGlobal("fetch", async () => new Response(body, { status: 503 }));
		try {
			await expect(createClient().requestJson("/status")).rejects.toMatchObject({
				status: 503,
				message: "Request failed (503)",
			});
		} finally {
			vi.unstubAllGlobals();
		}
	},
);

it.each(["late response", "pending body", "sign-out callback"])(
	"releases an unread response after %s",
	async (phase) => {
		const cancel = vi.fn();
		const reading = Promise.withResolvers<void>();
		const deferred = Promise.withResolvers<Response>();
		const controller = new AbortController();
		const body = new ReadableStream<Uint8Array>(
			{
				pull() {
					reading.resolve();
				},
				cancel,
			},
			{ highWaterMark: 0 },
		);
		const error = new Error("signed out");
		const client = createClient({
			fetch: () => deferred.promise,
			unauthorized() {
				throw error;
			},
		});
		const request = client.requestJson("/session", { signal: controller.signal });
		await nextTurn();
		if (phase === "late response") controller.abort(error);
		deferred.resolve(new Response(body, { status: phase === "sign-out callback" ? 401 : 200 }));
		if (phase === "pending body") {
			await reading.promise;
			controller.abort(error);
		}
		await expect(request).rejects.toBe(error);
		await nextTurn();
		expect(cancel).toHaveBeenCalledOnce();
		expect(body.locked).toBe(false);
	},
);

it("an opening failure after unsubscribe does not schedule another connection", async () => {
	const pending = Promise.withResolvers<WebSocket>();
	const disconnected = vi.fn();
	const stop = connectSocket(() => pending.promise, { opened: vi.fn(), message: vi.fn(), disconnected });
	stop();
	pending.reject(new Error("upgrade cancelled"));
	await nextTurn();
	expect(disconnected).not.toHaveBeenCalled();
});

it("ignores stale callbacks from detached sockets and superseded deadlines on the current one", async () => {
	vi.useFakeTimers();
	const timers = vi.spyOn(globalThis, "setTimeout");
	const scheduled = (delay: number) => {
		const callback = timers.mock.calls.findLast((call) => call[1] === delay)?.[0];
		if (typeof callback !== "function") throw new Error(`Timer missing for ${delay}`);
		return () => Reflect.apply(callback, undefined, []);
	};
	vi.stubGlobal(
		"WebSocket",
		class {
			readyState = 0;
			close = vi.fn();
		},
	);
	const first = new WebSocket("ws://local.invalid");
	const second = new WebSocket("ws://local.invalid");
	const handlers = { opened: vi.fn(), message: vi.fn(), disconnected: vi.fn() };
	const open = vi.fn().mockReturnValueOnce(first).mockReturnValue(second);
	const stop = connectSocket(open, handlers, { heartbeat: true });
	try {
		await vi.advanceTimersByTimeAsync(0);
		const expireOpen = scheduled(25000);
		const opened = first.onopen?.bind(first);
		const closed = first.onclose?.bind(first);
		const message = first.onmessage?.bind(first);
		opened?.(new Event("open"));
		expireOpen();
		expect(first.close).not.toHaveBeenCalled();
		const beat = new MessageEvent("message", { data: '{"heartbeat":1}' });
		message?.(beat);
		const expireBeat = scheduled(50000);
		message?.(beat);
		expireBeat();
		expect(first.close).not.toHaveBeenCalled();
		if (!closed) throw new Error("Missing close handler");
		Reflect.apply(closed, undefined, []);
		const reconnect = scheduled(400);
		await vi.advanceTimersByTimeAsync(400);
		opened?.(new Event("open"));
		Reflect.apply(closed, undefined, []);
		message?.(new MessageEvent("message", { data: "late" }));
		expireOpen();
		expireBeat();
		second.onopen?.(new Event("open"));
		expect(handlers.opened.mock.calls).toEqual([
			[first, false],
			[second, true],
		]);
		expect(handlers.disconnected).toHaveBeenCalledOnce();
		expect(handlers.message).not.toHaveBeenCalled();
		stop();
		await reconnect();
		expect(open).toHaveBeenCalledTimes(2);
	} finally {
		stop();
		timers.mockRestore();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	}
});

it("times out a stalled credential lookup and releases a late socket without replacing the recovered session", async () => {
	vi.useFakeTimers();
	vi.stubGlobal(
		"WebSocket",
		class {
			readyState = 1;
			close = vi.fn();
		},
	);
	const old = new WebSocket("ws://old.invalid");
	const fresh = new WebSocket("ws://new.invalid");
	const pending = Promise.withResolvers<WebSocket>();
	const attempts: AbortSignal[] = [];
	const handlers = { opened: vi.fn(), disconnected: vi.fn(), message: vi.fn() };
	const stop = connectSocket((refresh, signal) => {
		attempts.push(signal);
		return refresh ? fresh : pending.promise;
	}, handlers);
	try {
		await vi.advanceTimersByTimeAsync(25_400);
		expect(attempts[0]?.aborted).toBe(true);
		expect(handlers.opened).toHaveBeenCalledWith(fresh, true);
		pending.resolve(old);
		await vi.advanceTimersByTimeAsync(0);
		expect(old.close).toHaveBeenCalledOnce();
		expect(handlers.opened).toHaveBeenCalledOnce();
		expect(handlers.disconnected).toHaveBeenCalledOnce();
		expect(fresh.close).not.toHaveBeenCalled();
	} finally {
		stop();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	}
});

it("does not reconnect when the session owner signs out while cancelling pending credentials", async () => {
	vi.useFakeTimers();
	const handlers = { opened: vi.fn(), message: vi.fn(), disconnected: vi.fn() };
	const open = vi.fn((_refresh: boolean, signal: AbortSignal) => {
		signal.addEventListener("abort", () => stop(), { once: true });
		return Promise.withResolvers<WebSocket>().promise;
	});
	const stop = connectSocket(open, handlers);
	try {
		await vi.advanceTimersByTimeAsync(60000);
		expect(open).toHaveBeenCalledOnce();
		expect(handlers.disconnected).not.toHaveBeenCalled();
	} finally {
		stop();
		vi.useRealTimers();
	}
});
