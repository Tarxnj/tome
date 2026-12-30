import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { get } from "node:https";
import { connect } from "node:net";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import { connectRelay, serveRelay, revokeHost, inviteHost, readGrant, enrollHost } from "@tome/tunnel";
import { runCli } from "../../../cli.js";

it("enrolls once and presents only the workspace certificate to a phone over a blind gateway", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-enroll-"));
	function identity(prefix: string) {
		const cert = join(dir, `${prefix}.pem`),
			key = join(dir, `${prefix}.key`);
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"ec",
				"-pkeyopt",
				"ec_paramgen_curve:P-256",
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
		return { cert, key };
	}
	const gateway = identity("gateway"),
		workspace = identity("workspace");
	const ca = readFileSync(gateway.cert);
	const relay = await serveRelay({
		...gateway,
		dir,
		bind: "127.0.0.1",
		control: 0,
		port: 0,
		passthrough: "localhost",
	});
	const origin = `https://localhost:${relay.port}`;
	const control = `https://localhost:${relay.control}`;
	const folder = join(dir, "private");
	mkdirSync(folder);
	const file = join(folder, "grant.json");
	const start = (gateway = control, address = origin) =>
		createTomeServer({
			port: 0,
			dataDir: join(dir, "data"),
			devMode: true,
			phone: {
				port: 0,
				origin: address,
				tunnel: { file, gateway, ca },
				tls: { cert: readFileSync(workspace.cert), key: readFileSync(workspace.key) },
			},
		});
	let host = await start();
	const settings = async () => {
		const response = await fetch(`${host.url}/api/devices`, { headers: { "x-tome-token": host.token } });
		expect(response.status).toBe(200);
		return response.json();
	};
	const change = async (body: unknown) =>
		fetch(`${host.url}/api/devices/tunnel`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	const send = (trust: Buffer) =>
		new Promise<number | undefined>((resolve, reject) => {
			const req = get(`${origin}/api/bootstrap`, { ca: trust, agent: false }, (res) => {
				res.resume();
				resolve(res.statusCode);
			});
			req.on("error", reject);
			req.setTimeout(2400, () => req.destroy(new Error("timeout")));
		});
	try {
		const expired = inviteHost(dir, origin, control, 0);
		await expect(enrollHost(expired, file, ca)).rejects.toThrow("invitation");
		expect((await change({ action: "enroll", invitation: expired })).status).toBe(400);
		revokeHost(dir, origin);
		const invite = inviteHost(dir, origin, control);
		await expect(enrollHost(invite.replace("https:", "http:"), file, ca)).rejects.toThrow();
		expect(await settings()).toMatchObject({
			origin,
			relayConnected: false,
			tunnel: { status: "invitation", gateway: control },
		});
		expect((await change({ action: "reconnect" })).status).toBe(409);
		expect(
			(await change({ action: "enroll", invitation: invite.replace(control, "https://different.example") })).status,
		).toBe(400);
		expect(
			(
				await change({
					action: "enroll",
					invitation: invite.replace(encodeURIComponent(origin), encodeURIComponent("https://different.example")),
				})
			).status,
		).toBe(400);
		renameSync(folder, `${folder}.saved`);
		const missing = await change({ action: "enroll", invitation: invite });
		expect(missing.status).toBe(409);
		expect(await missing.text()).toContain("folder");
		renameSync(`${folder}.saved`, folder);
		const accepted = await Promise.all([
			change({ action: "enroll", invitation: invite }),
			change({ action: "enroll", invitation: invite }),
		]);
		expect(accepted.map((x) => x.status).sort()).toEqual([200, 409]);
		await expect(enrollHost(invite, `${file}.again`, ca)).rejects.toThrow("invitation");
		const grant = readGrant(file);
		expect(grant.origin).toEqual(origin);
		vi.stubEnv("TOME_RELAY_FILE", file);
		vi.stubEnv("TOME_PHONE_CERT", undefined);
		await expect(runCli([])).rejects.toThrow("TOME_PHONE_CERT");

		const phone = readFileSync(workspace.cert);
		await expect.poll(() => send(phone).catch(() => 0)).toBe(401);
		const info = await settings();
		expect(info.relayConnected).toBe(true);
		expect(JSON.stringify(info)).not.toContain(grant.token);
		await expect(send(ca)).rejects.toThrow();
		renameSync(file, `${file}.saved`);
		expect((await change({ action: "reconnect" })).status).toBe(409);
		renameSync(`${file}.saved`, file);
		const port = host.phonePort;
		if (!port) throw new Error("Expected the TLS phone listener");
		const pending = connect(port, "127.0.0.1");
		try {
			await once(pending, "connect");
			const closed = once(pending, "close", { signal: AbortSignal.timeout(4500) });
			await Promise.all([host.close(), closed]);
		} finally {
			pending.destroy();
		}
		await expect(start("http://localhost")).rejects.toThrow("HTTPS gateway");
		await expect(start(control, "https://other.example")).rejects.toThrow("certificate");
		await expect(start("https://other.example")).rejects.toThrow("grant");
		const original = connectRelay({ grant, port, ca });
		try {
			await expect.poll(() => original.status).toBe("connected");
			host = await start();
			await expect.poll(settings, { timeout: 5000 }).toMatchObject({
				relayConnected: false,
				tunnel: { status: "reconnecting", addressInUse: true },
			});
			expect(original.status).toBe("connected");
		} finally {
			original.close();
		}
		expect((await change({ action: "reconnect" })).status).toBe(200);
		await expect.poll(() => send(phone).catch(() => 0)).toBe(401);
		await expect.poll(settings).toMatchObject({ relayConnected: true, tunnel: { status: "connected" } });
		expect((await settings()).tunnel.addressInUse).toBeUndefined();
		revokeHost(dir, origin);
		relay.refresh();
		await expect(send(phone)).rejects.toThrow();
		await expect.poll(settings).toMatchObject({ relayConnected: false, tunnel: { status: "reconnecting" } });
		expect((await change({ action: "reconnect" })).status).toBe(200);
		await expect.poll(settings).toMatchObject({ relayConnected: false, tunnel: { status: "reconnecting" } });
	} finally {
		vi.unstubAllEnvs();
		await relay.close();
		await host.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
