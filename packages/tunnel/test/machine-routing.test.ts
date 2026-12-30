import { once } from "node:events";
import { Server } from "node:net";
import { request } from "node:https";
import { rmSync, writeFileSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { enrollFromCli, relayFixture } from "./relay-fixture.ts";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import {
	connectRelay,
	inviteHost,
	enrollHost,
	grantHost,
	readGrant,
	revokeHost,
	serveRelay,
	machineNetwork,
	type RelayConnection,
} from "@tome/tunnel";

async function expireAfterHeaders(gateway: string, ca: Buffer, source: ReturnType<typeof readGrant>) {
	const deadline = new AbortController();
	const timeout = AbortSignal.timeout;
	const targeted = vi
		.spyOn(AbortSignal, "timeout")
		.mockImplementation((ms) => (ms === 30000 ? deadline.signal : timeout(ms)));
	try {
		const call = request(`${gateway}/network/mini.tome.test`, {
			method: "POST",
			ca,
			agent: false,
			signal: timeout(5000),
			headers: { authorization: `Bearer ${source.token}`, "x-tome-origin": source.origin, "content-length": 2 },
		});
		const response = new Promise<IncomingMessage>((resolve, reject) => {
			call.once("response", resolve);
			call.once("error", reject);
		});
		call.end("{}");
		const body = await response;
		expect(body.statusCode).toBe(200);
		const interrupted = once(body, "error");
		deadline.abort();
		await expect(interrupted).resolves.toMatchObject([{ code: "ECONNRESET" }]);
	} finally {
		targeted.mockRestore();
	}
}

it("discovers and routes only within a machine group and checks revocation on each request", async () => {
	const options = relayFixture();
	const { dir, cert, ca } = options;
	// Exercise wildcard routing while keeping both test sockets on loopback.
	const listen = Server.prototype.listen;
	const bind = vi.spyOn(Server.prototype, "listen").mockImplementation(function (
		this: Server,
		port: unknown,
		host?: unknown,
	) {
		expect(host).toBe("0.0.0.0");
		return Reflect.apply(listen, this, [port, options.bind]);
	});
	const relay = await serveRelay({ ...options, bind: "0.0.0.0" }).finally(() => bind.mockRestore());
	const host = createServer();
	let connection: RelayConnection | undefined;
	try {
		host.listen(0, "127.0.0.1");
		await once(host, "listening");
		const address = host.address();
		if (!address || typeof address === "string") throw Error();
		const gateway = `https://localhost:${relay.control}`;
		const grant = (name: string, group?: string) => {
			const file = join(dir, `${name}.json`);
			grantHost(
				dir,
				`https://${name}.tome.test:${relay.port}`,
				file,
				relay.control,
				group ? { gateway, group } : undefined,
			);
			return readGrant(file);
		};
		const source = grant("desk", "owner"),
			target = grant("mini", "owner");
		const other = grant("other", "separate"),
			regular = grant("phone");
		const invite = inviteHost(dir, `https://invite.tome.test:${relay.port}`, gateway, Date.now(), "owner");
		const enrolled = join(dir, "enrolled.json");
		await expect(enrollHost(invite, enrolled, ca)).rejects.toThrow();
		const output = await enrollFromCli("join", invite, enrolled, cert);
		expect(output).toContain("grant access");
		await expect(enrollHost(invite, `${enrolled}again`, ca, true)).rejects.toThrow();
		await expect(enrollHost(invite, enrolled, ca, true)).rejects.toThrow(/new private relay file/);
		const linked = readGrant(enrolled);
		expect(linked.machine).toBe(gateway);
		expect((await machineNetwork(linked, ca).list()).map((m) => m.id)).toEqual(["desk.tome.test", "mini.tome.test"]);
		revokeHost(dir, linked.origin);
		const a = machineNetwork(source, ca),
			b = machineNetwork(target, ca);
		expect(b.authorizes(undefined)).toBe(false);
		await expect(a.call("../", {})).rejects.toThrow("Invalid machine.");
		await expect(a.call("desk.tome.test", {})).rejects.toThrow("Check machine availability");
		expect(b.authorizes(`Bearer ${source.token}`)).toBe(false);
		const memberFile = join(dir, "mini.tome.test.grant.group");
		const membership = readFileSync(memberFile);
		writeFileSync(memberFile, JSON.stringify({ origin: target.origin, group: "owner", hash: "invalid" }));
		expect(await a.list()).toEqual([]);
		writeFileSync(memberFile, membership);
		let response: "echo" | "malformed" | "disconnect" | "partial" | "stall" = "echo";
		let forwarded: string | undefined;
		host.on("request", async (req, res) => {
			forwarded = req.headers.authorization;
			if (!b.authorizes(req.headers.authorization) || !b.caller(req.headers.authorization))
				return res.writeHead(403).end();
			if (response === "malformed") return res.end("{");
			if (response === "stall") {
				res.write('{"id":');
				return;
			}
			if (response === "partial") {
				res.write('{"id":', () => res.destroy());
				return;
			}
			if (response === "disconnect") return req.destroy();
			for await (const part of req) res.write(part);
			res.end();
			return undefined;
		});
		const accessId = (await a.list())[0]?.accessId;
		expect(accessId).toMatch(/^[a-zA-Z0-9_-]{43}$/);
		expect(await a.list()).toEqual([{ id: "mini.tome.test", online: false, accessId }]);
		await expect(a.call("mini.tome.test", {})).rejects.toThrow();
		await expect(machineNetwork({ ...regular, machine: gateway }, ca).list()).rejects.toThrow();
		expect(await machineNetwork(other, ca).list()).toEqual([]);
		connection = connectRelay({ grant: target, port: address.port, ca });
		await expect.poll(() => connection?.status).toBe("connected");
		expect(await a.list()).toEqual([{ id: "mini.tome.test", online: true, accessId }]);
		const empty = request(`${gateway}/network/mini.tome.test`, {
			method: "POST",
			ca,
			agent: false,
			headers: { authorization: `Bearer ${source.token}`, "x-tome-origin": source.origin },
		});
		const emptyReply = new Promise<IncomingMessage>((resolve, reject) => {
			empty.once("response", resolve);
			empty.once("error", reject);
		});
		empty.end();
		const res = await emptyReply;
		expect(res.statusCode).toBe(413);
		res.resume();
		await expect(a.call("mini.tome.test", { action: "info" }, "0".repeat(43))).rejects.toThrow();
		await expect(a.call("mini.tome.test", { action: "info" }, accessId, AbortSignal.abort())).rejects.toMatchObject({
			name: "AbortError",
		});
		expect(await a.call("mini.tome.test", { action: "info" }, accessId)).toEqual({ action: "info" });
		const incoming = (await b.list())[0]?.accessId;
		expect(incoming).not.toEqual(accessId);
		expect(b.caller(forwarded)).toEqual(incoming);
		expect(b.caller(forwarded?.replace(String(incoming), String(accessId)))).toBeUndefined();
		await expect(machineNetwork(other, ca).call("mini.tome.test", {})).rejects.toThrow();
		response = "malformed";
		await expect(a.call("mini.tome.test", { action: "info" }, accessId)).rejects.toThrow("Invalid machine response");
		response = "disconnect";
		await expect(a.call("mini.tome.test", { action: "info" }, accessId)).rejects.toThrow(
			"Check machine availability",
		);
		response = "stall";
		await expireAfterHeaders(gateway, ca, source);
		const controller = new AbortController();
		const disconnected = vi.fn();
		host.once("request", (_req, res) => {
			res.once("close", disconnected);
			controller.abort();
		});
		await expect(a.call("mini.tome.test", { action: "info" }, accessId, controller.signal)).rejects.toMatchObject({
			name: "AbortError",
		});
		await expect.poll(() => disconnected, { timeout: 5000 }).toHaveBeenCalledOnce();
		response = "partial";
		await expect(a.call("mini.tome.test", { action: "info" }, accessId)).rejects.toThrow();
		response = "echo";
		await expect(a.call("mini.tome.test", { action: "info" }, accessId)).resolves.toEqual({ action: "info" });
		await new Promise<void>((resolve) => host.close(() => resolve()));
		await expect(a.call("mini.tome.test", { action: "info" }, accessId)).rejects.toThrow(
			"Check machine availability",
		);
		revokeHost(dir, target.origin);
		expect(await a.list()).toEqual([]);
		await expect(a.call("mini.tome.test", {})).rejects.toThrow();
		rmSync(join(dir, "mini.json"));
		grant("mini", "owner");
		expect((await a.list())[0]?.accessId).not.toEqual(accessId);
		revokeHost(dir, source.origin);
		await expect(a.list()).rejects.toThrow();
	} finally {
		connection?.close();
		host.close();
		await relay.close();
	}
});
