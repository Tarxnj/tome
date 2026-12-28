import { once } from "node:events";
import { get, createServer } from "node:http";
import { it, expect, vi } from "vitest";
import { listenHttp, closeHttp, canSendError } from "@tome/spine/http";

it("closes an HTTP application without interrupting completed responses", async () => {
	const server = createServer((_req, res) => {
		expect(canSendError(res)).toBe(true);
		res.end("ok");
		expect(canSendError(res)).toBe(false);
	});
	const port = await listenHttp(server);
	try {
		expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe("ok");
		await expect(listenHttp(createServer(), "127.0.0.1", port)).rejects.toMatchObject({ code: "EADDRINUSE" });
		await expect(closeHttp([server], { graceMs: 0 })).rejects.toThrow(RangeError);
	} finally {
		await closeHttp([server]);
	}
	await closeHttp([server]);
	expect(server.listening).toBe(false);
});

it("bounds shutdown of unfinished HTTP requests, upgraded clients and incomplete TLS handshakes", async () => {
	const started = Promise.withResolvers<void>();
	const server = createServer((req, res) => {
		res.write("begin");
		if (req.url === "/error") expect(canSendError(res)).toBe(false);
		else started.resolve();
	});
	const port = await listenHttp(server);
	const url = `http://127.0.0.1:${port}`;
	await expect(fetch(`${url}/error`)).rejects.toThrow();
	const req = get(url);
	req.on("error", () => {});
	const closed = once(req, "close");
	await started.promise;
	const destroy = vi.fn();
	let done: (() => void) | undefined;
	const terminate = vi.fn(() => done?.());
	await closeHttp([server], {
		graceMs: 10,
		sockets: [{ destroy }],
		upgrades: {
			close: (callback) => {
				done = callback;
			},
			clients: [{ terminate }],
		},
	});
	await closed;
	expect(destroy).toHaveBeenCalledOnce();
	expect(terminate).toHaveBeenCalledOnce();
});

it("fails to advertise a listener that has already stopped", async () => {
	const server = createServer();
	server.once("listening", () => server.close());
	await expect(listenHttp(server)).rejects.toThrow("HTTP listener unavailable");
});
it("closes a stuck HTTP request without any upgraded sockets", async () => {
	const started = Promise.withResolvers<void>();
	const server = createServer((_req, res) => {
		res.write("incomplete");
		started.resolve();
	});
	const port = await listenHttp(server);
	const request = get({ host: "127.0.0.1", port });
	request.on("error", () => {});
	try {
		await started.promise;
		await closeHttp([server], { graceMs: 10 });
		expect(server.listening).toBe(false);
	} finally {
		request.destroy();
		server.closeAllConnections();
	}
});
