import { expectPresent } from "../../../../../test/expect-present.ts";
import { once } from "node:events";
import { mkdtemp, realpath, rm, readFile, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("pairs a phone once, keeps its workspace after restart, and disconnects it on revocation", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-phone-"));
	const origin = "https://mini.example.test";
	const start = () => createTomeServer({ dataDir, port: 0, devMode: true, phone: { origin, port: 0 } });
	let app = await start();
	const phone = () => `http://127.0.0.1:${app.phonePort}`;
	const code = async () =>
		(
			await (
				await fetch(`${app.url}/api/devices/pair`, { method: "POST", headers: { "x-tome-token": app.token } })
			).json()
		).code as string;
	const pair = (value: string, site = origin) =>
		fetch(`${phone()}/pair`, {
			method: "POST",
			headers: { origin: site },
			body: new URLSearchParams({ name: "My phone", code: value }),
			redirect: "manual",
		});
	try {
		expect((await fetch(`${phone()}/api/bootstrap`)).status).toBe(401);
		const local = await fetch(`${phone()}/api/bootstrap`, { headers: { "x-tome-token": app.token } });
		expect(local.status).toBe(401);
		const landing = (path: string, mode: string) =>
			new Promise<number | undefined>((resolve, reject) => {
				get(
					phone() + path,
					{ headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": mode, "sec-fetch-dest": "document" } },
					(res) => {
						res.resume();
						resolve(res.statusCode);
					},
				).on("error", reject);
			});
		expect(await landing("/", "navigate")).toBe(200);
		expect(await landing("/api/bootstrap", "navigate")).toBe(403);
		expect(await landing("/", "cors")).toBe(403);
		const first = await code();
		expect((await pair(first, "https://elsewhere.example")).status).toBe(403);
		const other = first === "12345678" ? "12345677" : "12345678";
		for (let i = 0; i < 5; i++) expect((await pair(other)).status).toBe(401);
		expect((await pair(first)).status).toBe(401);
		const settings = async () =>
			(await fetch(`${app.url}/api/devices`, { headers: { "x-tome-token": app.token } })).json();
		expect((await settings()).pairingExpiresAt).toBeNull();
		const cancelled = await code();
		const current = await settings();
		expect(current.pairingExpiresAt).toBeTypeOf("string");
		expect(current).not.toHaveProperty("code");
		const cancel = (expiresAt: string) =>
			fetch(`${app.url}/api/devices/pair?expiresAt=${encodeURIComponent(expiresAt)}`, {
				method: "DELETE",
				headers: { "x-tome-token": app.token },
			});
		expect((await cancel(current.pairingExpiresAt)).ok).toBe(true);
		expect((await pair(cancelled)).status).toBe(401);
		const valid = await code();
		await cancel(current.pairingExpiresAt);
		const responses = await Promise.all([pair(valid), pair(valid)]);
		expect(responses.map((r) => r.status).sort()).toEqual([303, 401]);
		const setCookie = expectPresent(expectPresent(responses.find((r) => r.status === 303)).headers.get("set-cookie"));
		expect(setCookie).toContain("Secure; HttpOnly; SameSite=Strict");
		const cookie = expectPresent(setCookie.split(";")[0]);
		const folders = "/api/workspace-folders?root=workspaces";
		const listing = await fetch(phone() + folders, { headers: { cookie } });
		expect(listing.status).toBe(200);
		expect(await listing.json()).toMatchObject({ directory: await realpath(app.db.workspacesDir) });
		expect((await fetch(`${phone()}/api/session`, { headers: { cookie } })).status).toBe(403);
		for (const path of ["/api/host-modules", `/api/host-modules/${"a".repeat(64)}/history`])
			expect((await fetch(phone() + path, { headers: { cookie } })).status).toBe(403);
		for (const path of ["/api/devices/pair", "/api/devices/tunnel", "/api/host-modules"])
			expect((await fetch(phone() + path, { method: "POST", headers: { origin, cookie } })).status).toBe(403);
		expect((await fetch(`${phone()}/api/bootstrap`, { headers: { cookie } })).status).toBe(200);
		expect((await fetch(`${app.url}/api/bootstrap`, { headers: { cookie } })).status).toBe(401);
		await app.close();
		app = await start();
		expect((await fetch(`${phone()}/api/bootstrap`, { headers: { cookie } })).status).toBe(200);
		const profile = await app.db.getAgent("agent-tome");
		if (!profile) throw new Error("Missing default agent");
		const draft = join(profile.workspaceDir, "draft.txt");
		await writeFile(draft, "original");
		const file = "/api/computers/agent-tome/file?path=draft.txt";
		const preview = await fetch(phone() + file, { headers: { cookie } });
		const { version } = await preview.json();
		const edit = (content: string) =>
			fetch(phone() + file, {
				method: "PATCH",
				headers: { cookie, origin, "content-type": "application/json" },
				body: JSON.stringify({ version, content }),
			});
		expect((await edit("from phone")).status).toBe(200);
		expect((await edit("old version")).status).toBe(409);
		expect(await readFile(draft, "utf8")).toBe("from phone");
		const socket = new WebSocket(`${phone().replace("http:", "ws:")}/ws/events`, { origin, headers: { cookie } });
		await once(socket, "open", { signal: AbortSignal.timeout(3000) });
		const seen = once(socket, "close", { signal: AbortSignal.timeout(3000) });
		const devices = await (await fetch(`${app.url}/api/devices`, { headers: { "x-tome-token": app.token } })).json();
		expect(devices.devices).toHaveLength(1);
		expect(devices.pairingExpiresAt).toBeNull();
		expect(devices.devices[0].notifications).toBe(false);
		const result = await fetch(`${app.url}/api/devices/${devices.devices[0].id}`, {
			method: "DELETE",
			headers: { "x-tome-token": app.token },
		});
		expect(result.ok).toBe(true);
		await seen;
		expect((await edit("revoked")).status).toBe(401);
		const short = await pair(await code());
		const temporary = { cookie: expectPresent(expectPresent(short.headers.get("set-cookie")).split(";")[0]) };
		await app.db.sqlite.run("UPDATE tome_app_devices SET expires=?", Date.now() + 400);
		const events = new WebSocket(`${phone().replace("http:", "ws:")}/ws/events`, { origin, headers: temporary });
		await once(events, "open", { signal: AbortSignal.timeout(3000) });
		await once(events, "close", { signal: AbortSignal.timeout(2500) });
		expect((await fetch(`${phone()}/api/bootstrap`, { headers: temporary })).status).toBe(401);
		expect((await fetch(phone() + folders, { headers: temporary })).status).toBe(401);
		const retiring = await pair(await code());
		const signed = { origin, cookie: expectPresent(expectPresent(retiring.headers.get("set-cookie")).split(";")[0]) };
		for (const method of ["GET", "PATCH", "DELETE"]) {
			expect((await fetch(`${phone()}/api/diagnostics`, { headers: signed, method })).status).toBe(403);
		}
		const session = (method: string, suffix = "") =>
			fetch(`${phone()}/api/device-session${suffix}`, { headers: signed, method });
		expect((await session("POST")).status).toBe(405);
		expect((await session("PUT", "/notifications")).status).toBe(405);
		expect((await session("DELETE", "/notifications")).status).toBe(200);
		expect((await fetch(`${phone()}/api/machines/work`, { method: "PUT", headers: signed })).status).toBe(403);
		expect((await fetch(`${phone()}/api/devices/network`, { method: "POST", headers: signed })).status).toBe(403);
		const signedOut = await session("DELETE");
		expect(signedOut.status).toBe(200);
		expect(signedOut.headers.get("set-cookie")).toContain("Max-Age=0");
		expect((await session("GET")).status).toBe(401);
		const replacement = await pair(await code());
		const nextCookie = expectPresent(expectPresent(replacement.headers.get("set-cookie")).split(";")[0]);
		await app.close();
		app = await createTomeServer({ dataDir, port: 0, devMode: true });
		const disabled = await settings();
		expect(disabled.origin).toBeNull();
		expect(disabled.devices).toHaveLength(1);
		const headers = { "x-tome-token": app.token };
		expect((await fetch(`${app.url}/api/devices/pair`, { method: "POST", headers })).status).toBe(409);
		expect((await fetch(`${app.url}/api/devices/${disabled.devices[0].id}`, { method: "DELETE", headers })).ok).toBe(
			true,
		);
		expect((await settings()).devices).toHaveLength(0);
		await app.close();
		app = await start();
		expect((await fetch(`${phone()}/api/bootstrap`, { headers: { cookie: nextCookie } })).status).toBe(401);
		expect((await fetch(`${phone()}/api/bootstrap`, { headers: { cookie } })).status).toBe(401);
	} finally {
		await app.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
