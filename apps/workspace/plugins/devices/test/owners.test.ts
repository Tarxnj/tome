import { once } from "node:events";
import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { it, expect, onTestFinished, vi } from "vitest";
import { OwnerProcess } from "../server/owner-process.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function directory() {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-owners-"));
	let origin = "https://people.test";
	const start = () => createTomeServer({ dataDir, port: 0, phone: { origin, port: 0 } });
	let app = await start();
	onTestFinished(async () => {
		await app.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const restart = async (site = origin, beforeStart?: () => Promise<void>) => {
		await app.close();
		origin = site;
		await beforeStart?.();
		app = await start();
	};
	const address = () => `http://127.0.0.1:${app.phonePort}`;
	const host = (path = "", method = "GET", body?: unknown) =>
		fetch(`${app.url}/api/device-owners${path}`, {
			method,
			body: JSON.stringify(body),
			headers: { "x-tome-token": app.token },
		});
	const create = async (name: string): Promise<{ id: string; key: string }> => {
		const response = await host("", "POST", { name, trusted: true });
		expect(response.status).toBe(201);
		return response.json();
	};
	const login = async (key: string, name = "Browser", site = origin, current = "") => {
		const result = await fetch(`${address()}/owner-login`, {
			method: "POST",
			body: new URLSearchParams({ key, name }),
			redirect: "manual",
			headers: { origin: site, cookie: current },
		});
		const cookie = result.headers.get("set-cookie")?.split(";")[0] ?? "";
		const api = (path: string, method = "GET", body?: unknown) =>
			fetch(`${address()}/api/${path}`, {
				headers: { cookie, origin, "content-type": "application/json" },
				method,
				body: JSON.stringify(body),
			});
		return {
			result,
			cookie,
			api,
			socket: () =>
				new WebSocket(`${address().replace("http:", "ws:")}/ws/events?heartbeat=1`, {
					origin,
					headers: { cookie },
				}),
		};
	};
	return {
		host,
		create,
		login,
		origin,
		restart,
		dataDir,
		get app() {
			return app;
		},
	};
}

it("lets named owners share this workspace and end one person's sessions independently", async () => {
	const context = await directory();
	const { host, login, restart } = context;
	const add = async (name: string): Promise<{ key: string; id: string }> => {
		const response = await host("", "POST", { name, trusted: true, workspace: "shared" });
		expect(response.status).toBe(201);
		return response.json();
	};
	expect((await host("", "POST", { name: "Lee", workspace: "shared" })).status).toBe(400);
	const lee = await add("Lee");
	const ari = await add("Ari");
	const laptop = await login(lee.key, "Laptop");
	const second = await login(lee.key, "Mobile");
	const other = await login(ari.key);
	expect(laptop.result.status).toBe(303);
	expect(await (await laptop.api("device-session")).json()).toMatchObject({ owner: "Lee" });
	const created = await laptop.api("channels", "POST", { profileId: "agent-tome" });
	expect(created.ok).toBe(true);
	const { channel } = await created.json();
	expect(await (await other.api("bootstrap")).text()).toContain(channel.id);
	expect((await other.api("device-owners")).status).toBe(403);
	expect((await other.api("devices")).status).toBe(403);
	expect(await (await host()).json()).toMatchObject({
		owners: [
			{ name: "Ari", workspace: "shared" },
			{ name: "Lee", workspace: "shared" },
		],
	});
	const sessions = async (id: string) => (await (await host(`/${id}/sessions`)).json()).devices;
	const users = await sessions(lee.id);
	expect(users).toMatchObject([{ name: "Laptop" }, { name: "Mobile" }]);
	const [device] = await sessions(ari.id);
	expect((await host(`/${lee.id}/sessions/${device.id}`, "DELETE")).status).toBe(404);
	expect((await host(`/${lee.id}/sessions/${users[0].id}`, "DELETE")).ok).toBe(true);
	expect((await laptop.api("bootstrap")).status).toBe(401);
	await restart();
	expect((await second.api("bootstrap")).ok).toBe(true);
	const socket = second.socket();
	const closed = once(socket, "close", { signal: AbortSignal.timeout(8000) });
	await once(socket, "open", { signal: AbortSignal.timeout(8000) });
	const rotated = await host(`/${lee.id}/rotate`, "POST", { trusted: true, workspace: "shared" });
	expect(rotated.ok).toBe(true);
	await closed;
	expect((await second.api("bootstrap")).status).toBe(401);
	expect((await login(lee.key)).result.status).toBe(401);
	const returned = await login((await rotated.json()).key);
	expect(await (await returned.api("bootstrap")).text()).toContain(channel.id);
	await host(`/${lee.id}`, "DELETE");
	expect((await returned.api("bootstrap")).status).toBe(401);
	expect((await other.api("bootstrap")).ok).toBe(true);
	expect((await host(`/${lee.id}/rotate`, "POST", { trusted: true })).status).toBe(409);
}, 60000);

it("waits for a personal workspace to become idle before allowing a host restart", async () => {
	const { app, create, login } = await directory();
	const owner = await create("Alex");
	expect((await login(owner.key)).result.status).toBe(303);
	using idle = vi.spyOn(OwnerProcess.prototype, "idle").mockResolvedValueOnce(false);
	expect(await app.readyForRestart()).toBe(false);
	expect(await app.readyForRestart()).toBe(true);
	expect(idle).toHaveBeenCalledTimes(2);
});

it("requires host trust, issues keys once, and keeps a revoked account from reaching another owner", async () => {
	const { host, create, login } = await directory();
	expect((await host("", "POST", { name: "Dana" })).status).toBe(400);
	const dana = await create("Dana");
	expect(dana.key).toMatch(/^[\w-]{43}$/);
	expect((await host("", "POST", { name: "dana", trusted: true })).status).toBe(409);
	expect(await (await host()).text()).not.toContain(dana.key);
	expect((await login(dana.key, "Browser", "https://elsewhere.test")).result.status).toBe(403);
	expect((await login("a".repeat(43))).result.status).toBe(401);
	const viewer = await login(dana.key);
	expect(viewer.result.status).toBe(303);
	expect((await login(dana.key, "Another owner", undefined, viewer.cookie)).result.status).toBe(409);
	expect((await host(`/${dana.id}/sessions`, "POST")).status).toBe(404);
	expect(viewer.result.headers.get("set-cookie")).toContain("HttpOnly");
	expect((await viewer.api("device-owners")).status).toBe(403);
	expect((await viewer.api("devices")).status).toBe(403);
	const check = await viewer.api("device-session", "HEAD");
	expect(check.headers.get("x-tome-device")).toBe("paired");
	expect(check.headers.get("cache-control")).toBe("no-store");
	const socket = viewer.socket();
	const pulse = once(socket, "message", { signal: AbortSignal.timeout(5000) });
	await once(socket, "open", { signal: AbortSignal.timeout(5000) });
	expect(String((await pulse)[0])).toContain("heartbeat");
	const closed = once(socket, "close", { signal: AbortSignal.timeout(8000) });
	const sessions = await (await host(`/${dana.id}/sessions`)).json();
	expect(sessions.devices).toMatchObject([{ name: "Browser" }]);
	expect((await host(`/${dana.id}/sessions/${sessions.devices[0].id}`, "DELETE")).ok).toBe(true);
	await closed;
	expect((await viewer.api("bootstrap")).status).toBe(401);
	const challenge = await viewer.api("device-session", "HEAD");
	expect(challenge.status).toBe(401);
	expect(challenge.headers.get("www-authenticate")).toBe("TomeDevice");
	const next = await login(dana.key);
	expect(next.result.status).toBe(303);
	const rotate = await host(`/${dana.id}/rotate`, "POST", { trusted: true });
	expect(rotate.status).toBe(200);
	const updated = await rotate.json();
	expect(updated.key).not.toBe(dana.key);
	expect((await next.api("bootstrap")).status).toBe(401);
	expect((await login(dana.key)).result.status).toBe(401);
	expect((await login(updated.key, "New session")).result.status).toBe(303);
	expect((await (await host(`/${dana.id}/sessions`)).json()).devices).toMatchObject([{ name: "New session" }]);
}, 60000);

it("opens distinct storage and model credentials on one address and preserves each history across restart", async () => {
	const context = await directory();
	const { host, create, login, restart, dataDir } = context;
	const [sam, jo] = await Promise.all([create("Sam"), create("Jo")]);
	const [a, b] = await Promise.all([login(sam.key, "Sam phone"), login(jo.key, "Jo laptop")]);
	expect(a.result.status).toBe(303);
	expect(b.result.status).toBe(303);
	const [newA, newB] = await Promise.all([
		a.api("channels", "POST", { profileId: "agent-tome" }),
		b.api("channels", "POST", { profileId: "agent-tome" }),
	]);
	expect(newA.ok).toBe(true);
	expect(newB.ok).toBe(true);
	const [left, right] = await Promise.all([newA.json(), newB.json()]);
	expect(left.channel.id).not.toBe(right.channel.id);
	const save = await a.api("ai/api-key", "POST", { provider: "anthropic", apiKey: "sk-ant-unconnected-test" });
	expect(save.ok).toBe(true);
	const bootstrap = async (client: typeof a) => {
		const response = await client.api("bootstrap");
		expect(response.ok).toBe(true);
		expect(response.headers.get("content-encoding")).toBe("gzip");
		return response.json();
	};
	const own = await bootstrap(a);
	expect(JSON.stringify(own)).not.toContain("sk-ant-unconnected-test");
	expect(JSON.stringify(own)).not.toContain(right.channel.id);
	expect(JSON.stringify(own)).toContain(left.channel.id);
	const other = await bootstrap(b);
	expect(JSON.stringify(other)).not.toContain(left.channel.id);
	expect(JSON.stringify(other)).toContain(right.channel.id);
	expect(own.catalogue.connections.find((c: { id: string }) => c.id === "anthropic")?.ready).toBe(true);
	expect(other.catalogue.connections.find((c: { id: string }) => c.id === "anthropic")?.ready).toBeFalsy();
	expect((await b.api(`channels/${left.channel.id}`)).status).toBe(404);
	const keys = await Promise.all(
		[
			join(dataDir, "master.key"),
			...[sam, jo].map((user) => join(dataDir, "workspace-owners", user.id, "space", "master.key")),
		].map((p) => readFile(p)),
	);
	expect(new Set(keys.map((key) => key.toString("hex"))).size).toBe(3);
	await restart();
	expect(JSON.stringify(await bootstrap(a))).toContain(left.channel.id);
	expect(JSON.stringify(await bootstrap(b))).toContain(right.channel.id);
	expect((await host(`/${sam.id}`, "DELETE")).status).toBe(200);
	expect((await a.api("bootstrap")).status).toBe(401);
	expect((await login(sam.key)).result.status).toBe(401);
	expect(JSON.stringify(await bootstrap(b))).toContain(right.channel.id);
	const again = await (await host(`/${sam.id}/rotate`, "POST", { trusted: true })).json();
	expect(JSON.stringify(await bootstrap(await login(again.key)))).toContain(left.channel.id);
	expect((await a.api("bootstrap")).status).toBe(401);
	expect((await b.api("device-session", "DELETE")).ok).toBe(true);
	expect((await b.api("bootstrap")).status).toBe(401);
}, 60000);

it("keeps a new owner's workspace running when an older request resumes after key rotation", async () => {
	const context = await directory();
	const { host, create, login } = context;
	const person = await create("Alex");
	const old = await login(person.key);
	const db = context.app.db.sqlite;
	const get = db.get.bind(db);
	const resolved = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const hold = vi.spyOn(db, "get").mockImplementation(async (sql, ...params) => {
		const owner = await get(sql, ...params);
		if (owner && "id" in owner && owner.id === person.id) {
			resolved.resolve();
			await release.promise;
		}
		return owner;
	});
	const delayed = old.api("bootstrap");
	try {
		await Promise.race([
			resolved.promise,
			delayed.then(() => {
				throw new Error("The request finished before resolving its owner.");
			}),
		]);
		hold.mockRestore();
		const replacement = await (await host(`/${person.id}/rotate`, "POST", { trusted: true })).json();
		const fresh = await login(replacement.key, "Current");
		expect(fresh.result.status).toBe(303);
		release.resolve();
		expect((await delayed).status).toBe(401);
		expect((await (await host()).json()).owners).toMatchObject([{ id: person.id, running: true }]);
		expect((await fresh.api("bootstrap")).ok).toBe(true);
	} finally {
		hold.mockRestore();
		release.resolve();
		await delayed;
	}
}, 60000);

it("rejects an in-flight sign-in if the host disabled the account before confirming its session", async () => {
	const { host, create, login } = await directory();
	const person = await create("Mia");
	const signIn = OwnerProcess.prototype.signIn;
	const revoke = vi.spyOn(OwnerProcess.prototype, "signIn").mockImplementationOnce(async function (
		this: OwnerProcess,
		name,
	) {
		const cookie = await signIn.call(this, name);
		expect((await host(`/${person.id}`, "DELETE")).ok).toBe(true);
		return cookie;
	});
	try {
		const { result, cookie } = await login(person.key);
		expect(result.status).toBe(401);
		expect(cookie).toBe("");
	} finally {
		revoke.mockRestore();
	}
}, 60000);

it("resumes at a changed private address and lets an owner retry after restoring their workspace key", async () => {
	const { create, login, restart, dataDir, host } = await directory();
	const person = await create("Omar");
	const first = await login(person.key);
	expect(first.result.status).toBe(303);
	await restart("https://new-people.test");
	expect((await first.api("bootstrap")).status).toBe(401);
	const second = await login(person.key, "New address");
	expect((await second.api("bootstrap")).status).toBe(200);
	const path = join(dataDir, "workspace-owners", person.id, "space", "master.key");
	const backup = `${path}.bak`;
	const warning = vi.spyOn(process, "emitWarning");
	try {
		await restart(undefined, () => rename(path, backup));
		await vi.waitFor(
			() => expect(warning).toHaveBeenCalledWith(expect.stringContaining("Could not reopen a personal workspace")),
			{ timeout: 25000 },
		);
		expect((await host()).ok).toBe(true);
		expect((await second.api("bootstrap")).status).toBe(503);
		await rename(backup, path);
		expect((await second.api("bootstrap")).status).toBe(200);
	} finally {
		warning.mockRestore();
	}
}, 80000);

it("handles missing, disabled and unused owners without starting a personal workspace", async () => {
	const { host, create, app, origin } = await directory();
	const missing = "/00000000-0000-0000-0000-000000000000";
	for (const [method, path] of [
		["GET", "/unknown"],
		["DELETE", ""],
		["DELETE", missing],
		["GET", `${missing}/sessions`],
		["POST", `${missing}/rotate`],
	] as const) {
		expect((await host(path, method, method === "POST" ? { trusted: true } : undefined)).status).toBe(404);
	}
	expect((await host("", "POST", { name: "\t", trusted: true })).status).toBe(400);
	expect((await host("", "POST", { name: "  ", trusted: true })).status).toBe(400);
	const person = await create("Remy");
	expect(await (await host(`/${person.id}/sessions`)).json()).toEqual({ devices: [] });
	const address = `http://127.0.0.1:${app.phonePort}/owner-login`;
	expect((await fetch(address, { headers: { origin } })).status).toBe(404);
	for (const body of [`key=${person.key}`, "key=invalid&name=Phone"]) {
		expect((await fetch(address, { headers: { origin }, method: "POST", body })).status).toBe(401);
	}
	expect((await (await host()).json()).owners).toMatchObject([{ id: person.id, running: false }]);
});
