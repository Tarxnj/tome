import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import { hostControls } from "../server/background.js";
import { sourceUpdates } from "../server/source-updates.js";

it("limits desktop shutdown to the local owner and drains before closing", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-host-controls-"));
	const closed = vi.fn();
	const host = await createTomeServer({
		dataDir: dir,
		webDistDir: null,
		port: 0,
		phone: { origin: "https://example.test", port: 0 },
		backgroundHost: "desktop",
		appExtensions: [
			sourceUpdates(async () => true, closed),
			hostControls(
				"desktop",
				() => 4188,
				async () => {
					await host.close();
					closed();
				},
			),
		],
	});
	const path = "/api/installation/background";
	const controls = host.url + path;
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const send = (body: unknown) => fetch(controls, { method: "POST", headers, body: JSON.stringify(body) });
	try {
		const response = await fetch(`${host.url}/api/bootstrap`, { headers });
		expect(await response.json()).toMatchObject({ backgroundHost: "desktop" });
		const pair = await fetch(`${host.url}/api/devices/pair`, { method: "POST", headers });
		const phone = `http://127.0.0.1:${host.phonePort}`;
		const origin = "https://example.test";
		const paired = await fetch(`${phone}/pair`, {
			method: "POST",
			headers: { origin },
			redirect: "manual",
			body: new URLSearchParams({ code: (await pair.json()).code, name: "Test phone" }),
		});
		const cookie = paired.headers.get("set-cookie")?.split(";")[0] ?? "";
		expect(cookie).toBeTruthy();
		const bootstrap = await fetch(`${phone}/api/bootstrap`, { headers: { cookie } });
		expect(bootstrap.status).toBe(200);
		const data = await bootstrap.json();
		expect(data).not.toHaveProperty("backgroundHost");
		expect(data).not.toHaveProperty("sourceUpdates");
		const updates = `${phone}/api/installation/updates`;
		expect((await fetch(updates, { headers: { cookie } })).status).toBe(403);
		expect(
			(
				await fetch(updates, {
					method: "POST",
					headers: { origin, cookie, "content-type": "application/json" },
					body: JSON.stringify({ action: "check" }),
				})
			).status,
		).toBe(403);
		const blocked = await fetch(phone + path, {
			method: "POST",
			headers: { origin, cookie, "content-type": "application/json" },
			body: JSON.stringify({ action: "stop" }),
		});
		expect(blocked.status).toBe(403);
		expect((await fetch(controls, { method: "POST", body: '{"action":"stop"}' })).ok).toBe(false);
		expect((await send({ action: "stop", port: 7777 })).status).toBe(400);
		expect((await send({ action: "restart" })).status).toBe(400);
		expect((await send({ action: "disable" })).status).toBe(409);
		expect(closed).not.toHaveBeenCalled();
		const stopped = await send({ action: "stop" });
		expect(stopped.status).toBe(202);
		expect(await stopped.json()).toEqual({ restarting: false });
		await expect.poll(() => closed.mock.calls.length, { timeout: 3000 }).toBe(1);
	} finally {
		await host.close();
		rmSync(dir, { force: true, recursive: true });
	}
});
