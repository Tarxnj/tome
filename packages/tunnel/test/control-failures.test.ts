import { EventEmitter } from "node:events";
import { writeSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { ServerResponse, IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { relayCommand } from "@tome/tunnel/cli";
import { connectRelay, enrollHost, grantHost, inviteHost, machineNetwork, readGrant, serveRelay } from "@tome/tunnel";
import { redeem } from "../src/grants.ts";
import { routeMachines } from "../src/network.ts";
import { relayFixture } from "./relay-fixture.ts";

vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	return { ...fs, writeSync: vi.fn(fs.writeSync) };
});
const pending: EventEmitter[] = [];
vi.mock("ws", async (original) => ({
	...(await original<typeof import("ws")>()),
	WebSocket: class extends EventEmitter {
		constructor() {
			super();
			pending.push(this);
		}
		terminate = vi.fn();
	},
}));
vi.mock("../src/gateway.ts", () => ({ serveRelay: vi.fn() }));

let reply: { body: string | Buffer; statusCode?: number };
vi.mock("node:https", async (original) => ({
	...(await original<typeof import("node:https")>()),
	request(...args: unknown[]) {
		const onResponse = args.at(-1);
		if (typeof onResponse !== "function") throw new Error("Expected a response handler");
		const request = new PassThrough();
		request.once("finish", () => {
			const response = Object.assign(new PassThrough(), { statusCode: reply.statusCode });
			onResponse(response);
			response.end(reply.body);
		});
		return request;
	},
}));

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	pending.length = 0;
});

const origin = "https://desk.test",
	machine = "https://gateway.test";
const grant = { origin, machine, token: "A".repeat(43), control: 443 };

it("applies the default listener and certificate forwarding settings without opening a public socket", async () => {
	const close = vi.fn(async () => {});
	const server = vi.mocked(serveRelay).mockResolvedValue({ port: 443, control: 8443, refresh() {}, close });
	vi.stubEnv("TOME_RELAY_BIND", undefined);
	vi.stubEnv("TOME_RELAY_PORT", undefined);
	vi.stubEnv("TOME_RELAY_CONTROL_PORT", undefined);
	vi.stubEnv("TOME_RELAY_PASSTHROUGH", "desk.test");
	vi.stubEnv("TOME_RELAY_CERT", "cert");
	vi.stubEnv("TOME_RELAY_KEY", "key");
	vi.spyOn(console, "log").mockImplementation(() => {});
	const prior = new Set(process.listeners("SIGTERM"));
	await relayCommand(["serve"]);
	const shutdown = process.listeners("SIGTERM").find((f) => !prior.has(f));
	if (!shutdown) throw new Error("Expected a shutdown handler");
	try {
		expect(server).toHaveBeenCalledWith(
			expect.objectContaining({ bind: "0.0.0.0", port: 443, control: 8443, passthrough: "desk.test" }),
		);
		shutdown("SIGTERM");
		expect(close).toHaveBeenCalledOnce();
	} finally {
		process.off("SIGTERM", shutdown);
		process.off("SIGINT", shutdown);
	}
});

it("preserves the invitation after a mismatched group and reports partial writes", () => {
	const { dir } = relayFixture();
	const invitation = inviteHost(dir, origin, machine, Date.now(), "home");
	const code = new URLSearchParams(new URL(invitation).hash.slice(1)).get("code");
	if (!code) throw Error("Missing code");
	expect(redeem(dir, origin, code, false)).toBeUndefined();
	vi.mocked(writeSync).mockReturnValueOnce(0);
	expect(() => redeem(dir, origin, code, true)).toThrow("Relay enrollment failed");
	expect(redeem(dir, origin, code, true)).toHaveLength(43);
});

it("rejects oversized tokens and accepts a valid enrollment on the implicit HTTPS port", async () => {
	const { dir } = relayFixture();
	const invitation = inviteHost(dir, origin, machine);
	const file = join(dir, "private");
	reply = { statusCode: 200, body: "A".repeat(44) };
	await expect(enrollHost(invitation, file)).rejects.toThrow(/Invalid enrollment response/);
	reply = { statusCode: 200, body: grant.token };
	await enrollHost(invitation, file);
	expect(readGrant(file)).toEqual({ origin, control: 443, gateway: machine, token: grant.token });
});

it("bounds directory responses and rejects malformed content", async () => {
	const machines = machineNetwork(grant);
	reply = { statusCode: 200, body: "[{}]" };
	await expect(machines.list()).rejects.toThrow("Invalid machine directory");
	reply = { statusCode: 200, body: Buffer.alloc(16 * 1024 * 1024 + 1) };
	await expect(machines.list()).rejects.toThrow("Machine response too large");
});

it("returns a gateway error if the forwarded response lacks an HTTP status", async () => {
	const { dir } = relayFixture();
	const file = join(dir, "source");
	grantHost(dir, origin, file, 443, { group: "home", gateway: machine });
	grantHost(dir, "https://other.test", join(dir, "target"), 443, { group: "home", gateway: machine });
	const incoming = new IncomingMessage(new Socket());
	incoming.headers = {
		"x-tome-origin": origin,
		authorization: `Bearer ${readGrant(file).token}`,
		"content-length": "2",
	};
	incoming.url = "/network/other.test";
	incoming.method = "POST";
	const outgoing = new ServerResponse(incoming);
	reply = { body: "{}" };

	routeMachines(incoming, outgoing, dir, () => true, { port: 443, host: "127.0.0.1", ca: Buffer.alloc(0) });
	incoming.push("{}");
	incoming.push(null);
	await expect.poll(() => outgoing.statusCode).toBe(502);
});

it("ignores invalid stream IDs and late events after shutdown", () => {
	const { machine: _, ...direct } = grant;
	const link = connectRelay({ grant: direct, port: 8080 });
	const control = pending[0];
	if (!control) throw new Error("Missing control socket");
	try {
		control.emit("open");
		control.emit("message", "bad");
		control.emit("error", new Error("disconnected"));
		expect(pending).toHaveLength(1);
		link.close();
		control.emit("open");
		control.emit("message", "0".repeat(36));
		expect(link.status).toBe("closed");
		expect(pending).toHaveLength(1);
	} finally {
		link.close();
		control.emit("close");
	}
});

it("does not reopen a closed connection when a handshake finishes late", () => {
	const link = connectRelay({ grant, port: 8080 });
	link.close();
	pending[0]?.emit("open");
	expect(link.status).toBe("closed");
	pending[0]?.emit("close");
});

it("terminates the control channel after the heartbeat expires", () => {
	vi.useFakeTimers();
	const link = connectRelay({ grant, port: 8080 });
	try {
		const control = pending[0];
		if (!control || !("terminate" in control)) throw new Error("Missing control socket");
		control.emit("open");
		vi.advanceTimersByTime(45000);
		expect(control.terminate).toHaveBeenCalledOnce();
	} finally {
		link.close();
		pending[0]?.emit("close");
		vi.useRealTimers();
	}
});

it("backs off a busy address, honors the server delay and resets only after a stable connection", () => {
	vi.useFakeTimers({ now: Date.UTC(2026, 1, 1) });
	vi.spyOn(Math, "random").mockReturnValue(0);
	const link = connectRelay({ grant, port: 8080 });
	function current() {
		const ws = pending.at(-1);
		if (!ws) throw new Error("Missing control socket");
		return ws;
	}
	function expectRetryAfter(delay: number) {
		const before = pending.length;
		vi.advanceTimersByTime(delay - 1);
		expect(pending).toHaveLength(before);
		vi.advanceTimersByTime(1);
		expect(pending).toHaveLength(before + 1);
	}
	try {
		for (const [code, hint, wait] of [
			[409, undefined, 15000],
			[409, "72", 72000],
			[409, "invalid", 60000],
			[429, "9".repeat(400), 3600000],
			[503, "date", 45000],
		] as const) {
			const ws = current();
			const header = hint === "date" ? new Date(Date.now() + wait).toUTCString() : hint;
			ws.emit("unexpected-response", {}, { statusCode: code, headers: { "retry-after": header } });
			expect("terminate" in ws && ws.terminate).toHaveBeenCalledOnce();
			ws.emit("close");
			expect(link.addressInUse).toBe(code === 409);
			expectRetryAfter(wait);
		}
		current().emit("open");
		expect(link.addressInUse).toBe(false);
		current().emit("close");
		expectRetryAfter(24000);
		current().emit("open");
		vi.advanceTimersByTime(30000);
		current().emit("close");
		expectRetryAfter(1000);
	} finally {
		link.close();
		vi.useRealTimers();
	}
});

it("ends pending streams when their control channel disconnects", () => {
	const link = connectRelay({ grant, port: 8080 });
	try {
		const control = pending[0];
		if (!control) throw new Error("Missing control socket");
		control.emit("open");
		control.emit("message", "0".repeat(36));
		const child = pending[1];
		if (!child || !("terminate" in child)) throw new Error("Missing stream");
		control.emit("close");
		expect(child.terminate).toHaveBeenCalledOnce();
		expect(link.status).toBe("reconnecting");
	} finally {
		link.close();
	}
});
