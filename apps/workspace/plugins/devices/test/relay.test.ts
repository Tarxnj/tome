import { expectPresent } from "../../../../../test/expect-present.ts";
import { it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:https";
import { connect } from "node:net";
import { once } from "node:events";
import { WebSocket } from "ws";
import { createTomeServer } from "../../../src/http/http-server.js";
import { runCli } from "../../../cli.js";
import { serveRelay, connectRelay, readGrant, type RelayConnection } from "@tome/tunnel";

it("shows the gateway commands through the workspace CLI", async () => {
	const log = vi.spyOn(console, "log").mockImplementation(() => {});
	try {
		await runCli(["relay", "--help"]);
		expect(log).toHaveBeenCalledWith(expect.stringMatching(/^tome relay serve .*invite .*enroll/));
	} finally {
		log.mockRestore();
	}
});

it("rejects incomplete relay settings and leaves an existing grant file untouched", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-relay-cli-"));
	const config = join(dir, "host.json");
	const origin = "https://workspace.example";
	vi.stubEnv("TOME_RELAY_DIR", dir);
	vi.stubEnv("TOME_RELAY_CERT", undefined);
	vi.stubEnv("TOME_RELAY_CONTROL_PORT", "8443");
	try {
		await expect(runCli(["relay", "serve"])).rejects.toThrow("TOME_RELAY_CERT");
		await expect(runCli(["relay", "grant", origin])).rejects.toThrow("Use tome relay");
		await expect(runCli(["relay", "grant", `${origin}/extra`, config])).rejects.toThrow("HTTPS hostname");
		await runCli(["relay", "grant", origin, config]);
		const grant = readGrant(config);
		const other = "https://second.example";
		await expect(runCli(["relay", "grant", other, config])).rejects.toThrow();
		expect(readGrant(config)).toEqual(grant);
		await runCli(["relay", "grant", other, `${config}.second`]);
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			await runCli(["relay", "list"]);
			expect(log.mock.calls).toEqual([["second.example"], ["workspace.example"]]);
			await runCli(["relay", "revoke", other]);
			log.mockClear();
			await runCli(["relay", "list"]);
			expect(log.mock.calls).toEqual([["workspace.example"]]);
		} finally {
			log.mockRestore();
		}
		vi.stubEnv("TOME_RELAY_FILE", config);
		vi.stubEnv("TOME_TUNNEL_TOKEN_FILE", "named");
		await expect(runCli([])).rejects.toThrow("either a relay or a named tunnel");
		vi.stubEnv("TOME_TUNNEL_TOKEN_FILE", undefined);
		vi.stubEnv("TOME_PHONE_ORIGIN", other);
		await expect(runCli([])).rejects.toThrow("must match");
	} finally {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	}
});

it.each(["request", "heartbeat", "replacement", "shutdown"])(
	"relays authenticated phone traffic after a restart and revokes it on the next %s",
	async (trigger) => {
		const dir = mkdtempSync(join(tmpdir(), "tome-relay-"));
		const cert = join(dir, "test.pem"),
			key = join(dir, "key.pem");
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-days",
				"1",
				"-subj",
				"/CN=localhost",
				"-addext",
				"subjectAltName=DNS:localhost",
				"-keyout",
				key,
				"-out",
				cert,
			],
			{ stdio: "ignore" },
		);
		const ca = readFileSync(cert);
		let relay = await serveRelay({ dir, cert, key, bind: "127.0.0.1", port: 0, control: 0 });
		const origin = `https://localhost:${relay.port}`;
		let connection: RelayConnection | undefined;
		const host = await createTomeServer({
			dataDir: join(dir, "local"),
			port: 0,
			devMode: true,
			phone: { port: 0, origin },
		});
		const config = join(dir, "host.json");
		const send = (path: string, body?: string, cookie = "") =>
			new Promise<{ status?: number; cookie?: string }>((resolve, reject) => {
				const req = request(
					origin + path,
					{
						ca,
						agent: false,
						method: body ? "POST" : "GET",
						headers: {
							origin,
							cookie,
							"content-type": "application/x-www-form-urlencoded",
							"x-tome-token": host.token,
						},
					},
					(res) => {
						res.resume();
						res.once("end", () =>
							resolve({
								...(res.statusCode !== undefined && { status: res.statusCode }),
								...(res.headers["set-cookie"]?.[0] && {
									cookie: res.headers["set-cookie"][0].split(";", 1)[0] ?? "",
								}),
							}),
						);
					},
				);
				req.setTimeout(3000, () => req.destroy(new Error("relay timeout")));
				req.once("error", reject);
				req.end(body);
			});
		try {
			vi.stubEnv("TOME_RELAY_DIR", dir);
			vi.stubEnv("TOME_RELAY_CONTROL_PORT", String(relay.control));
			await runCli(["relay", "grant", origin, config]);
			const grant = readGrant(config);
			await expect(runCli(["relay", "grant", origin, `${config}2`])).rejects.toThrow();
			const invalid = new WebSocket(`wss://localhost:${relay.control}/host`, {
				ca,
				handshakeTimeout: 3000,
				headers: { authorization: `Bearer ${"a".repeat(43)}`, "x-tome-origin": origin },
			});
			await expect(once(invalid, "open")).rejects.toMatchObject({ code: "ECONNRESET" });
			expect((await send("/api/bootstrap")).status).toBe(503);
			connection = connectRelay({ grant, port: expectPresent(host.phonePort), ca });
			await expect.poll(async () => (await send("/api/bootstrap")).status).toBe(401);
			const { code } = await (
				await fetch(`${host.url}/api/devices/pair`, { method: "POST", headers: { "x-tome-token": host.token } })
			).json();
			const response = await send("/pair", new URLSearchParams({ code, name: "Mobile" }).toString());
			expect(response.cookie).toBeTruthy();
			expect((await send("/api/bootstrap", undefined, response.cookie)).status).toBe(200);
			if (trigger === "shutdown") {
				const control = connect(relay.control, "127.0.0.1");
				const clients = [connect(relay.port, "127.0.0.1"), control];
				try {
					await Promise.all(clients.map((client) => once(client, "connect")));
					const unexpected: Error[] = [];
					for (const client of clients) {
						client.on("error", (error: NodeJS.ErrnoException) => {
							if (error.code !== "ECONNRESET") unexpected.push(error);
						});
					}
					// Leave one socket idle and the other partway through a TLS handshake.
					control.write(Buffer.from([0x16, 0x03]));
					await Promise.all([
						relay.close(),
						expect.poll(() => clients.every((client) => client.closed), { timeout: 2000 }).toBe(true),
					]);
					expect(unexpected).toEqual([]);
				} finally {
					for (const client of clients) client.destroy();
				}
				return;
			}
			await relay.close();
			relay = await serveRelay({ dir, cert, key, bind: "127.0.0.1", port: relay.port, control: relay.control });
			await expect
				.poll(async () => (await send("/api/bootstrap", undefined, response.cookie)).status, { timeout: 6000 })
				.toBe(200);
			const ws = new WebSocket(`${origin.replace("https:", "wss:")}/ws/events`, {
				ca,
				origin,
				headers: { cookie: expectPresent(response.cookie) },
			});
			await once(ws, "open");
			const closed = once(ws, "close");
			await runCli(["relay", "revoke", origin]);
			if (trigger === "replacement") {
				await runCli(["relay", "grant", origin, `${config}.new`]);
				const replacement = new WebSocket(`wss://localhost:${relay.control}/host`, {
					ca,
					handshakeTimeout: 3000,
					headers: { authorization: `Bearer ${readGrant(`${config}.new`).token}`, "x-tome-origin": origin },
				});
				try {
					await once(replacement, "open");
					await closed;
				} finally {
					replacement.terminate();
				}
				return;
			}
			if (trigger === "heartbeat") relay.refresh();
			else expect((await send("/api/bootstrap", undefined, response.cookie)).status).toBe(503);
			await closed;
			expect((await send("/api/bootstrap", undefined, response.cookie)).status).toBe(503);
		} finally {
			vi.unstubAllEnvs();
			connection?.close();
			await relay.close();
			await host.close();
			rmSync(dir, { recursive: true, force: true });
		}
	},
);
