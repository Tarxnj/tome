import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { createClient, connectSocket } from "@tome/spine/client";
import { decodeEvent, successResponse } from "@tome/spine/protocol";
import { createHostFixture } from "@tome/spine/testing";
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
		await expect(client.requestJson("/failed")).rejects.toThrow("Unavailable");
		await expect(client.requestJson("/busy")).rejects.toThrow("Request failed (503)");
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
