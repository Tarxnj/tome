import { workerActivity, DeviceSettingsSchema, PairingCodeSchema, readSchema } from "@tome/shared";
import { openObject, connectObjects, socketChannel } from "@tome/kit/objects";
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
	const code = async () => {
		const response = await fetch(`${app.url}/api/devices/pair`, {
			method: "POST",
			headers: { "x-tome-token": app.token },
		});
		return readSchema(PairingCodeSchema, await response.json()).code;
	};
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
		const access = (path: string, method = "GET") => fetch(phone() + path, { headers: { cookie, origin }, method });
		const check = await access("/api/device-session", "HEAD");
		expect(check.status).toBe(200);
		expect(check.headers.get("x-tome-device")).toBe("paired");
		expect(check.headers.get("cache-control")).toBe("no-store");
		expect((await access("/api/activity/tasks")).status).toBe(200);
		for (const name of ["saved-reports", "discord"]) {
			const enabled = await fetch(`${app.url}/api/optional-apps`, {
				method: "POST",
				headers: { "x-tome-token": app.token },
				body: JSON.stringify({ name, enabled: true }),
			});
			expect(enabled.status).toBe(200);
		}
		for (const path of ["/api/reports?profile=agent-tome", "/api/discord", "/api/channels/test/device-work"]) {
			for (const method of ["GET", "POST"]) expect((await access(path, method)).status).toBe(403);
		}
		for (const path of [
			"/api/diagnostics/traces",
			"/api/diagnostics/workers",
			"/api/backups/continuous",
			"/api/backups/remote",
			"/api/backups/restore/remote",
			"/api/backups/restore",
			"/api/backups/key-storage",
		]) {
			expect((await access(path)).status).toBe(403);
		}
		expect((await access("/api/backups/continuous", "POST")).status).toBe(403);
		for (const path of ["/api/backups/restore/remote", "/api/backups/remote"])
			expect((await access(path, "POST")).status).toBe(403);
		expect((await access("/api/backups/key-storage", "POST")).status).toBe(403);
		expect((await access("/api/backups/restore", "POST")).status).toBe(403);
		expect((await access("/api/apps/requests/pending", "POST")).status).toBe(403);
		for (const flow of [
			"sign-in",
			"google-sign-in",
			"configuration",
			"authentication",
			"sign-out",
			"cancel-sign-in",
		]) {
			expect((await access(`/api/apps/tracker/${flow}`, "POST")).status).toBe(403);
		}
		const folders = "/api/workspace-folders?root=workspaces";
		const listing = await fetch(phone() + folders, { headers: { cookie } });
		expect(listing.status).toBe(200);
		expect(await listing.json()).toMatchObject({ directory: await realpath(app.db.workspacesDir) });
		expect((await fetch(`${phone()}/api/session`, { headers: { cookie } })).status).toBe(403);
		for (const path of ["/api/devices/programs", "/api/host-modules", `/api/host-modules/${"a".repeat(64)}/history`])
			expect((await fetch(phone() + path, { headers: { cookie } })).status).toBe(403);
		for (const path of [
			"/api/devices/pair",
			"/api/devices/tunnel",
			"/api/host-modules",
			"/api/host-modules/workspace",
		])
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
		const socket = new WebSocket(`${phone().replace("http:", "ws:")}/ws/events?sequence=1&heartbeat=1`, {
			origin,
			headers: { cookie },
		});
		const heartbeat = once(socket, "message", { signal: AbortSignal.timeout(3000) });
		await once(socket, "open", { signal: AbortSignal.timeout(3000) });
		expect(String((await heartbeat)[0])).toBe('{"heartbeat":1}');
		const objects = new WebSocket(`${phone().replace("http:", "ws:")}/ws/objects?heartbeat=1`, {
			origin,
			headers: { cookie },
		});
		const objectPulse = once(objects, "message", { signal: AbortSignal.timeout(3000) });
		await once(objects, "open", { signal: AbortSignal.timeout(3000) });
		const link = connectObjects(socketChannel(objects, { heartbeat: true }));
		expect(String((await objectPulse)[0])).toBe('{"heartbeat":1}');
		await expect(openObject(link, workerActivity, "local")).rejects.toThrow();
		const objectsClosed = once(objects, "close", { signal: AbortSignal.timeout(3000) });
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
		await Promise.all([seen, objectsClosed]);
		expect(link.signal.aborted).toBe(true);
		expect((await edit("revoked")).status).toBe(401);
		const revoked = await fetch(`${phone()}/api/device-session`, { headers: { origin, cookie } });
		expect(revoked.status).toBe(401);
		expect(revoked.headers.get("www-authenticate")).toBe("TomeDevice");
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
		for (const operation of ["fingerprint", "identity", "connect", "connection"]) {
			expect((await fetch(`${phone()}/api/machines/${operation}`, { method: "POST", headers: signed })).status).toBe(
				403,
			);
		}
		expect((await fetch(`${phone()}/api/devices/network`, { method: "POST", headers: signed })).status).toBe(403);
		const chat = await app.runtime.createChannel({ agentId: "agent-tome" });
		const previewUrl = `/api/channels/${chat.id}/preview/app`;
		const fit = await fetch(phone() + previewUrl, {
			method: "POST",
			headers: { ...signed, "content-type": "application/json" },
			body: JSON.stringify({ action: "fit", viewportId: 1, width: 414, height: 827 }),
		});
		expect(fit.status).toBe(403);
		const instructions = () => fetch(`${phone()}/api/channels/${chat.id}/instructions`, { headers: signed });
		expect(await (await instructions()).json()).toEqual({
			prompt: "",
			toolMenu: "",
			bytes: 0,
			extensions: [],
			next: null,
			redacted: false,
			request: null,
			requests: [],
			sections: [],
			tokens: 0,
			tools: [],
		});
		const signedOut = await session("DELETE");
		expect(signedOut.status).toBe(200);
		expect(signedOut.headers.get("set-cookie")).toContain("Max-Age=0");
		expect((await session("GET")).status).toBe(401);
		const challenge = await session("HEAD");
		expect(challenge.status).toBe(401);
		expect(challenge.headers.get("www-authenticate")).toBe("TomeDevice");
		expect(challenge.headers.has("x-tome-device")).toBe(false);
		expect((await instructions()).status).toBe(401);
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

it("pairs one browser through a private link, replacing previous links and codes", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-device-link-"));
	const origin = "https://work.test";
	const app = await createTomeServer({ dataDir, port: 0, phone: { origin, port: 0 } });
	const url = `http://127.0.0.1:${app.phonePort}`;
	const local = (path: string, method = "POST") =>
		fetch(`${app.url}/api/devices${path}`, { method, headers: { "x-tome-token": app.token } });
	const link = async () => {
		const response = await local("/pair?method=link");
		expect(response.status).toBe(201);
		const { link, expiresAt } = await response.json();
		expect(link).toMatch(/^https:\/\/work\.test\/pair-device#[\w-]{43}$/);
		expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now() + 9 * 60_000);
		return new URL(link).hash.slice(1);
	};
	const submit = (token: string, from = origin) =>
		fetch(`${url}/pair`, {
			method: "POST",
			body: new URLSearchParams({ token, name: "Tablet" }),
			headers: { origin: from },
			redirect: "manual",
		});
	try {
		const first = await link();
		const next = await link();
		expect((await submit(first)).status).toBe(401);
		expect((await submit(next, "https://other.test")).status).toBe(403);
		expect(await (await local("", "GET")).text()).not.toContain(next);
		const page = await fetch(`${url}/pair-device`);
		expect(page.headers.get("cache-control")).toBe("no-store");
		expect(await page.text()).not.toContain(next);
		const accepted = await submit(next);
		expect(accepted.status).toBe(303);
		expect((await submit(next)).status).toBe(401);
		const cookie = expectPresent(accepted.headers.get("set-cookie")?.split(";")[0]);
		expect((await fetch(`${url}/api/device-session`, { headers: { origin, cookie } })).status).toBe(200);
		expect(
			(await fetch(`${url}/api/devices/pair?method=link`, { method: "POST", headers: { origin, cookie } })).status,
		).toBe(403);
		const old = await link();
		await local("/pair");
		expect((await submit(old)).status).toBe(401);
		expect((await local("/pair?method=none")).status).toBe(400);
	} finally {
		await app.close();
		await rm(dataDir, { force: true, recursive: true });
	}
});

it("confirms a device only after the phone returns the cookie, even across a host restart", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-phone-confirm-"));
	const origin = "https://mini.example.test";
	const start = () => createTomeServer({ dataDir, port: 0, devMode: true, phone: { origin, port: 0 } });
	let app = await start();
	const desktop = (path = "", method = "GET") =>
		fetch(`${app.url}/api/devices${path}`, { method, headers: { "x-tome-token": app.token } });
	const settings = async () => readSchema(DeviceSettingsSchema, await (await desktop()).json());
	const issue = async () => readSchema(PairingCodeSchema, await (await desktop("/pair", "POST")).json()).code;
	const phone = (path: string, cookie: string, code?: string) =>
		fetch(`http://127.0.0.1:${app.phonePort}${path}`, {
			method: code ? "POST" : "GET",
			headers: { origin, cookie },
			...(code ? { body: new URLSearchParams({ code, name: "My phone" }) } : {}),
			redirect: "manual",
		});
	const pair = async (code: string) => {
		const response = await phone("/pair", "", code);
		expect(response.status).toBe(303);
		return expectPresent(response.headers.get("set-cookie")?.split(";")[0]);
	};
	try {
		const code = await issue();
		const lost = await pair(code);
		const accepted = await settings();
		expect(accepted.pairingExpiresAt).toBeNull();
		expect(accepted.devices).toMatchObject([{ name: "My phone", pending: true }]);
		expect((await phone("/api/bootstrap", "")).status).toBe(401);
		expect((await phone("/pair", "", code)).status).toBe(401);
		await app.close();
		app = await start();
		expect((await settings()).devices).toEqual(accepted.devices);
		expect((await desktop(`/${expectPresent(accepted.devices[0]).id}`, "DELETE")).status).toBe(200);
		expect((await phone("/api/bootstrap", lost)).status).toBe(401);
		const received = await pair(await issue());
		await app.close();
		app = await start();
		const bootstrap = () => phone("/api/bootstrap", received);
		expect((await Promise.all([bootstrap(), bootstrap()])).map((reply) => reply.status)).toEqual([200, 200]);
		expect((await settings()).devices).toMatchObject([{ name: "My phone", pending: false }]);
		const fresh = await issue();
		const staleTab = await phone("/pair", received, fresh);
		expect(staleTab.status).toBe(303);
		expect(staleTab.headers.has("set-cookie")).toBe(false);
		expect((await settings()).devices).toHaveLength(1);
		const late = await pair(fresh);
		await app.db.sqlite.run(
			"UPDATE tome_app_devices SET pending_until=? WHERE pending_until IS NOT NULL",
			Date.now(),
		);
		expect((await phone("/api/bootstrap", late)).status).toBe(401);
		expect((await settings()).devices).toHaveLength(1);
		expect((await bootstrap()).status).toBe(200);
		await app.db.sqlite.exec(
			"DELETE FROM tome_app_devices WHERE pending_until IS NOT NULL; ALTER TABLE tome_app_devices DROP COLUMN pending_until; DELETE FROM tome_app_migrations WHERE id>=26;",
		);
		await app.close();
		app = await start();
		expect((await settings()).devices).toMatchObject([{ pending: false }]);
		expect((await bootstrap()).status).toBe(200);
	} finally {
		await app.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
