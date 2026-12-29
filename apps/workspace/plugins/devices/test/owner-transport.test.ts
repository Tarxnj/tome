import { once } from "node:events";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { PassThrough } from "node:stream";
import { closeHttp, listenHttp } from "@tome/kit/http";
import { expect, it, onTestFinished } from "vitest";
import { serveOwner, upgradeOwner } from "../server/owner-transport.js";
import { deviceCookieName } from "../server/phone-access.js";

async function owner() {
	const worker = createServer();
	const target = { port: await listenHttp(worker), proof: "private-loopback", token: "owner" };
	const front = createServer((req, res) => serveOwner(req, res, target));
	const url = `http://127.0.0.1:${await listenHttp(front)}`;
	onTestFinished(() => closeHttp([front, worker]));
	return { worker, target, url };
}

function events(path = "/ws/events") {
	const req = new IncomingMessage(new Socket());
	req.method = "GET";
	req.url = path;
	req.headers.upgrade = "websocket";
	req.push(null);
	return req;
}

it("forwards only the assigned session and reports a workspace that stopped before replying", async () => {
	const { worker, url } = await owner();
	worker.once("request", (req, res) => res.end(JSON.stringify(req.headers)));
	const response = await fetch(url, {
		headers: { cookie: "another=tab", "x-tome-token": "local", "content-type": "application/json" },
	});
	const headers = await response.json();
	expect(headers).toMatchObject({
		"content-type": "application/json",
		"x-tome-owner-proxy": "private-loopback",
		cookie: `${deviceCookieName}=owner`,
	});
	expect(headers).not.toHaveProperty("x-tome-token");
	worker.once("request", (req) => req.socket.destroy());
	const missing = await fetch(url);
	expect(missing.status).toBe(503);
	expect(await missing.json()).toEqual({ error: "The owner workspace is unavailable." });
});

it("rejects unrelated upgrade paths locally and converts refused upgrades to a closed sign-in response", async () => {
	const { worker, target } = await owner();
	const unrelated = new PassThrough();
	upgradeOwner(events("/api/"), unrelated, Buffer.alloc(0), target);
	expect(unrelated.destroyed).toBe(true);
	for (const reset of [false, true]) {
		worker.once("upgrade", (_req, stream) => {
			if (reset) stream.destroy();
			else stream.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
		});
		const socket = new PassThrough();
		const finished = once(socket, "finish");
		upgradeOwner(events(), socket, Buffer.alloc(0), target);
		await finished;
		expect(String(socket.read())).toBe("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
	}
});

it("skips work for a phone that disconnected before its workspace started", async () => {
	const { worker, target, url } = await owner();
	const received: (string | undefined)[] = [];
	worker.on("request", (req, res) => {
		received.push(req.url);
		res.end("ready");
	});
	worker.on("upgrade", (req, socket) => {
		received.push(req.url);
		socket.destroy();
	});

	const req = events("/api/bootstrap");
	const response = new ServerResponse(req);
	response.assignSocket(req.socket);
	const closed = once(response, "close");
	response.destroy();
	await closed;
	serveOwner(req, response, target);
	const socket = new PassThrough();
	const disconnected = once(socket, "close");
	socket.destroy();
	await disconnected;
	upgradeOwner(events(), socket, Buffer.alloc(0), target);

	expect(await (await fetch(`${url}/next`)).text()).toBe("ready");
	expect(received).toEqual(["/next"]);
});

it("releases late worker replies when a disconnect precedes the close event", async () => {
	const { worker, target } = await owner();
	const req = events("/api/bootstrap");
	const response = new ServerResponse(req);
	const streamed = Promise.withResolvers<void>();
	worker.once("request", (_, res) => {
		// Node marks the response destroyed before the socket emits close.
		response.destroyed = true;
		res.once("close", streamed.resolve);
		res.write("pending");
	});
	serveOwner(req, response, target);
	await streamed.promise;
	expect(response.headersSent).toBe(false);
	const socket = new PassThrough({ emitClose: false });
	const released = Promise.withResolvers<void>();
	worker.once("upgrade", (_req, stream) => {
		socket.destroy();
		stream.once("close", () => released.resolve());
		stream.once("end", () => stream.destroy());
		stream.resume();
		onTestFinished(() => {
			stream.destroy();
		});
		stream.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
	});
	upgradeOwner(events(), socket, Buffer.alloc(0), target);
	await released.promise;
});
