import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Server } from "node:net";
import { TLSSocket } from "node:tls";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { request } from "node:https";
import { join } from "node:path";
import { grantHost, inviteHost, readGrant, revokeHost, serveRelay } from "@tome/tunnel";
import WebSocket from "ws";
import { expect, it, onTestFinished, vi } from "vitest";
import { relayFixture } from "./relay-fixture.ts";

async function gateway(passthrough?: string) {
	const config = relayFixture();
	const relay = await serveRelay({ ...config, ...(passthrough ? { passthrough } : {}) });
	onTestFinished(() => relay.close());
	const origin = `https://localhost:${relay.port}`;
	const tls = { ca: config.ca, servername: "localhost" };
	function status(port: number, path: string, headers: Record<string, string> = {}, servername = "localhost") {
		return new Promise((resolve, reject) => {
			const req = request(
				{
					...tls,
					servername,
					host: config.bind,
					port,
					agent: false,
					path,
					headers,
					method: path === "/join" || path === "/enroll" ? "POST" : "GET",
					signal: AbortSignal.timeout(3000),
				},
				(res) => {
					res.resume();
					resolve(res.statusCode);
				},
			);
			req.on("error", reject);
			req.end();
		});
	}
	const open = async (headers: Record<string, string>, path = "/host") => {
		const socket = new WebSocket(`wss://localhost:${relay.control}${path}`, {
			...tls,
			headers,
			handshakeTimeout: 2500,
		});
		await once(socket, "open");
		return socket;
	};
	function authorize(name: string) {
		const path = join(config.dir, name);
		grantHost(config.dir, origin, path, relay.control);
		return { "x-tome-origin": origin, authorization: `Bearer ${readGrant(path).token}` };
	}
	return { config, relay, origin, status, open, authorize };
}

it("rejects malformed, expired and damaged enrollment records and keeps the gateway available", async () => {
	const { config, relay, origin, status } = await gateway();
	const gatewayUrl = `https://localhost:${relay.control}`;
	const headers = { "x-tome-origin": origin, authorization: `Bearer ${"a".repeat(43)}` };
	expect(await status(relay.control, "/")).toBe(404);
	expect(await status(relay.control, "/network")).toBe(403);
	expect(await status(relay.control, "/join")).toBe(403);
	expect(await status(relay.control, "/network", { ...headers, "x-tome-origin": "invalid" })).toBe(403);
	expect(await status(relay.control, "/join", headers)).toBe(403);
	expect(await status(relay.control, "/join", { ...headers, "x-tome-origin": `${origin}/path` })).toBe(403);
	const expired = inviteHost(config.dir, origin, gatewayUrl, 0, "team");
	const code = new URLSearchParams(new URL(expired).hash.slice(1)).get("code");
	expect(await status(relay.control, "/join", { ...headers, authorization: `Bearer ${code}` })).toBe(403);
	writeFileSync(join(config.dir, "localhost.grant"), "{");
	expect(await status(relay.control, "/join", headers)).toBe(503);
	expect(await status(relay.port, "/")).toBe(503);
	expect(await status(relay.port, "/", { host: "localhost" }, "")).toBe(503);
	await expect(serveRelay({ ...config, port: relay.port })).rejects.toMatchObject({ code: "EADDRINUSE" });
});

it("rejects duplicate and untrusted hosts and rechecks access during replacement and routing", async () => {
	const { config, relay, origin, open, authorize, status } = await gateway();
	const headers = authorize("first");
	for (const invalid of [
		{},
		{ ...headers, origin },
		{ ...headers, "x-tome-tls": "host" },
		{ ...headers, authorization: `Bearer ${"a".repeat(43)}` },
	]) {
		await expect(open(invalid)).rejects.toThrow();
	}
	const first = await open(headers);
	await expect(open(headers, "/stream/00000000-0000-0000-0000-000000000000")).rejects.toThrow();
	await expect(open(headers)).rejects.toThrow(/409/);
	const replaced = once(first, "close");
	revokeHost(config.dir, origin);
	const next = await open(authorize("next"));
	await replaced;
	const closed = once(next, "close");
	revokeHost(config.dir, origin);
	expect(await status(relay.port, "/")).toBe(503);
	await closed;
});

it("keeps a responding host through the next heartbeat", async () => {
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	try {
		const { open, authorize } = await gateway();
		const socket = await open(authorize("host"));
		for (let i = 0; i < 2; i++) {
			const ping = once(socket, "ping");
			vi.advanceTimersByTime(15000);
			await ping;
			const pong = once(socket, "pong");
			socket.ping();
			await pong;
		}
		socket.close();
		await once(socket, "close");
	} finally {
		vi.useRealTimers();
	}
});

it("closes a passthrough connection when the host is offline", async () => {
	const { relay, status } = await gateway("localhost");
	expect(
		await status(relay.control, "/enroll", {
			"x-tome-origin": "https://different.test",
			authorization: `Bearer ${"a".repeat(43)}`,
		}),
	).toBe(403);
	await expect(status(relay.port, "/")).rejects.toMatchObject({ code: "ECONNRESET" });
});

it.skipIf(process.platform === "win32")("starts with the CLI and closes both listeners on termination", async () => {
	const config = relayFixture();
	const proc = spawn(
		process.execPath,
		["--input-type=module", "-e", 'import {relayCommand} from "./cli.ts"; await relayCommand(["serve"])'],
		{
			cwd: new URL("../src/", import.meta.url),
			timeout: 15000,
			killSignal: "SIGKILL",
			env: {
				...process.env,
				TOME_RELAY_BIND: config.bind,
				TOME_RELAY_PORT: "0",
				TOME_RELAY_CONTROL_PORT: "0",
				TOME_RELAY_CERT: config.cert,
				TOME_RELAY_KEY: config.key,
				TOME_RELAY_DIR: config.dir,
				TOME_RELAY_PASSTHROUGH: "",
			},
		},
	);
	const closed = once(proc, "close");
	const lines = createInterface({ input: proc.stdout });
	try {
		const first = await lines[Symbol.asyncIterator]().next();
		const found = String(first.value).match(/HTTPS port (\d+) and host port (\d+)/);
		if (!found) throw Error("No listening ports");
		proc.kill("SIGTERM");
		expect(await closed).toEqual([0, null]);
		const reused = await serveRelay({ ...config, port: Number(found[1]), control: Number(found[2]) });
		await reused.close();
	} finally {
		lines.close();
		if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
		await closed;
	}
});

it("closes the listener when the platform cannot report its TCP address", async () => {
	const config = relayFixture();
	let listener: Server | undefined;
	const address = vi.spyOn(Server.prototype, "address").mockImplementationOnce(function (this: Server) {
		listener = this;
		return null;
	});
	try {
		await expect(serveRelay(config)).rejects.toThrow("No TCP port");
		expect(listener?.listening).toBe(false);
	} finally {
		address.mockRestore();
		if (listener?.listening) listener.close();
	}
});

it("disposes stalled connections when their handshake times out or fails", async () => {
	const { open, authorize, status, relay } = await gateway();
	const socket = await open(authorize("host"));
	const timeout = vi.spyOn(TLSSocket.prototype, "setTimeout");
	const send = vi.spyOn(WebSocket.prototype, "send");
	try {
		for (const event of ["timeout", "error"]) {
			const id = once(socket, "message");
			const request = expect(status(relay.port, "/")).rejects.toThrow();
			await id;
			const index = timeout.mock.calls.findLastIndex(([ms]) => ms === 10000);
			const client = timeout.mock.contexts[index];
			if (!(client instanceof TLSSocket)) throw new Error("Expected a pending client");
			client.emit(event, new Error("stream closed"));
			await request;
			expect(client.destroyed).toBe(true);
		}
		const host = send.mock.contexts.at(-1);
		if (!(host instanceof WebSocket)) throw new Error("Expected host");
		const closed = once(socket, "close");
		host.emit("error", new Error("control failure"));
		await closed;
	} finally {
		send.mockRestore();
		timeout.mockRestore();
		socket.terminate();
	}
});
