import { DeviceSettingsSchema, PairingCodeSchema, workerActivity, readSchema } from "@tome/shared";
import { connectObjects, openObject, socketChannel } from "@tome/kit/objects";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("keeps workspace administration per confirmed phone and releases held objects on withdrawal", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-phone-admin-"));
	const origin = "https://private.example.test";
	const policyFile = join(dataDir, "managed.json");
	const writePolicy = (locks: object) =>
		writeFile(policyFile, JSON.stringify({ version: 1, scopes: { "plugin:approvals": { locks } } }));
	await writePolicy({});
	const start = () => createTomeServer({ dataDir, port: 0, phone: { origin, port: 0 }, policyFile });
	let host = await start();
	const remote = () => `http://127.0.0.1:${host.phonePort}`;
	const computer = (path = "", method = "GET", body?: unknown) =>
		fetch(`${host.url}/api/devices${path}`, {
			headers: { "x-tome-token": host.token },
			method,
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	const devices = async () => readSchema(DeviceSettingsSchema, await (await computer()).json()).devices;
	const pair = async (name: string) => {
		const { code } = readSchema(PairingCodeSchema, await (await computer("/pair", "POST")).json());
		const response = await fetch(`${remote()}/pair`, {
			method: "POST",
			headers: { origin },
			body: new URLSearchParams({ code, name }),
			redirect: "manual",
		});
		const cookie = expectPresent(response.headers.get("set-cookie")?.split(";")[0]);
		const id = expectPresent((await devices()).find((d) => d.name === name)).id;
		const request = (path: string, method = "GET", body?: unknown) =>
			fetch(remote() + path, {
				method,
				headers: { cookie, origin, "content-type": "application/json" },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			});
		const limits = () => request("/api/settings", "PATCH", { codeSeconds: 120 });
		const exportChoice = (allowAuditExport: boolean) =>
			request("/api/plugin-settings/approvals", "PATCH", { allowAuditExport });
		return { request, id, cookie, limits, exportChoice };
	};
	try {
		const phone = await pair("Private");
		const grant = (administration: unknown) => computer(`/${phone.id}`, "PATCH", { administration });
		expect((await grant(true)).status).toBe(409);
		expect((await phone.request("/api/bootstrap")).status).toBe(200);
		const other = await pair("Travel");
		await other.request("/api/bootstrap");
		expect((await grant("false")).status).toBe(400);
		expect((await phone.limits()).status).toBe(403);
		expect((await phone.exportChoice(false)).status).toBe(403);
		expect((await phone.request(`/api/devices/${phone.id}`, "PATCH")).status).toBe(403);
		expect((await phone.request("/api/diagnostics/tasks")).status).toBe(403);
		expect((await grant(true)).ok).toBe(true);
		expect((await grant(true)).ok).toBe(true);
		await host.close();
		host = await start();
		expect(await (await phone.request("/api/bootstrap")).json()).toMatchObject({ administration: true });
		expect((await devices()).find((d) => d.id === phone.id)).toMatchObject({ administration: true });
		expect((await phone.limits()).status).toBe(200);
		expect((await other.limits()).status).toBe(403);
		expect((await phone.exportChoice(true)).status).toBe(200);
		expect((await other.exportChoice(false)).status).toBe(403);
		expect((await other.request("/api/managed-policy/reload", "POST")).status).toBe(403);
		await writePolicy({ allowAuditExport: false });
		expect((await phone.request("/api/managed-policy/reload", "POST")).status).toBe(200);
		expect((await phone.exportChoice(true)).status).toBe(403);
		expect((await phone.request("/api/audit/export.csv")).status).toBe(403);
		expect((await other.request("/api/bootstrap")).status).toBe(200);
		await writePolicy({});
		expect((await phone.request("/api/managed-policy/reload", "POST")).status).toBe(200);
		expect((await phone.request("/api/audit/export.csv")).status).toBe(200);
		for (const path of [
			"/api/diagnostics",
			"/api/diagnostics/tasks",
			"/api/diagnostics/workers",
			"/api/machines",
			"/api/backups/continuous",
			"/api/backups/remote",
		]) {
			expect((await phone.request(path)).status, path).toBe(200);
			expect((await other.request(path)).status, path).toBe(403);
		}
		for (const path of ["/api/backups/continuous", "/api/backups/remote"]) {
			expect((await other.request(path, "POST", { action: "disable" })).status, path).toBe(403);
			expect((await phone.request(path, "POST", { action: "disable" })).status, path).toBe(200);
		}
		for (const path of ["/api/backups/restore", "/api/backups/restore/remote"])
			expect((await phone.request(path, "POST")).status, path).toBe(403);
		for (const path of [
			"/api/backups/key-storage",
			"/api/devices",
			"/api/device-owners",
			"/api/host-modules",
			"/api/app-services",
			"/api/channels/sample/device-work",
		])
			expect((await phone.request(path)).status, path).toBe(403);
		const plugin = new WebSocket(`${remote().replace("http:", "ws:")}/api/plugins/example/live`, {
			origin,
			headers: { cookie: phone.cookie },
		});
		await expect(once(plugin, "open", { signal: AbortSignal.timeout(3000) })).rejects.toThrow(/403/);
		const objects = new WebSocket(`${remote().replace("http:", "ws:")}/ws/objects`, {
			origin,
			headers: { cookie: phone.cookie },
		});
		await once(objects, "open", { signal: AbortSignal.timeout(4000) });
		const link = connectObjects(socketChannel(objects));
		await openObject(link, workerActivity, "local");
		const closed = once(objects, "close", { signal: AbortSignal.timeout(4000) });
		expect((await grant(false)).ok).toBe(true);
		await closed;
		expect(link.signal.aborted).toBe(true);
		expect((await phone.exportChoice(false)).status).toBe(403);
		expect((await phone.request("/api/diagnostics/tasks")).status).toBe(403);
		expect((await phone.request("/api/backups/remote")).status).toBe(403);
		expect((await phone.request("/api/bootstrap")).status).toBe(200);
		expect((await computer(`/${phone.id}`, "DELETE")).ok).toBe(true);
		expect((await grant(true)).status).toBe(409);
		expect((await phone.request("/api/bootstrap")).status).toBe(401);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
