import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { GuestLinks } from "../server/guest-links.js";
import * as phoneTunnel from "../../devices/server/phone-tunnel.js";
import { TomeDb } from "../../../src/storage/database.js";
import { createTomeServer } from "../../../src/http/http-server.js";

it.skipIf(process.platform === "win32")(
	"limits temporary links to new guests and closes access without interrupting private invitations",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-guest-links-"));
		const record = join(dir, "listener");
		const phone = { origin: "https://private.test", port: 0, sharing: true };
		const host = await createTomeServer({ dataDir: dir, port: 0, phone });
		try {
			const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
			const route = `/api/channels/${chat.id}/sharing`;
			const owner = (path: string, body?: unknown, method = body ? "POST" : "GET") =>
				fetch(host.url + path, { method, body: JSON.stringify(body), headers: { "x-tome-token": host.token } });
			const toggle = (method: string) => owner("/api/devices/guest-links", undefined, method);
			const invite = async (name: string, online: boolean) =>
				new URL((await (await owner(route + (online ? "?online=1" : ""), { name, role: "viewer" })).json()).url);
			expect(await (await owner("/api/devices")).json()).toMatchObject({
				origin: phone.origin,
				privateSharing: true,
			});
			const privateLink = await invite("Private", false);
			expect(privateLink.origin).toBe(phone.origin);
			vi.stubEnv("PATH", dir);
			expect((await toggle("POST")).status).toBe(503);
			await writeFile(
				join(dir, "cloudflared"),
				`#!${process.execPath}
require("node:fs").writeFileSync(${JSON.stringify(record)},process.argv.at(-1));
console.error(" https://project.trycloudflare.com ");
setInterval(()=>{if(require("node:fs").existsSync(${JSON.stringify(`${record}.stop`)})) process.exit(1)},50);`,
				{ mode: 0o700 },
			);
			const started = await Promise.all([toggle("POST"), toggle("POST")]);
			expect(started.map((r) => r.status).sort()).toEqual([200, 409]);
			const base = await readFile(record, "utf8");
			expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
			const link = await invite("Maya", true);
			expect(link.origin).toBe("https://project.trycloudflare.com");
			const guest = (path: string, init?: RequestInit) => fetch(base + path, init);
			for (const path of [
				"/",
				"/api/bootstrap",
				"/api/devices",
				"/api/devices/pair",
				"/ws/events",
				"/api/a2a",
				"/api/network/incoming",
				privateLink.pathname,
				`/api${privateLink.pathname}`,
			])
				expect((await guest(path)).status).toBe(404);
			const root = `/api${link.pathname}`;
			const other = await fetch(`http://127.0.0.1:${host.phonePort}${root}/join`, {
				method: "POST",
				headers: { origin: phone.origin },
				body: JSON.stringify({ token: link.hash.slice(1) }),
			});
			expect(other.status).toBe(404);
			const claim = (origin: string) =>
				guest(`${root}/join`, {
					method: "POST",
					headers: { origin },
					body: JSON.stringify({ token: link.hash.slice(1) }),
				});
			expect((await claim(phone.origin)).status).toBe(403);
			const joined = await Promise.all([claim(link.origin), claim(link.origin)]);
			expect(joined.map((r) => r.status).sort()).toEqual([200, 401]);
			const cookie =
				joined
					.find((r) => r.ok)
					?.headers.get("set-cookie")
					?.split(";")[0] ?? "";
			const headers = { cookie, origin: link.origin };
			expect((await guest(root, { headers })).status).toBe(200);
			expect(
				(
					await guest(`${root}/agent`, {
						method: "POST",
						headers,
						body: JSON.stringify({ nonce: "a".repeat(16), delivery: "followUp", body: "No" }),
					})
				).status,
			).toBe(403);
			expect((await guest(root, { headers: { "sec-fetch-site": "cross-site", cookie } })).status).toBe(403);
			const grant = await owner(
				`${route}/members/${link.pathname.split("/").at(-1)}`,
				{ role: "viewer", control: "stop" },
				"PATCH",
			);
			expect(grant.status).toBe(200);
			const current = vi.spyOn(host.runtime, "currentRunId").mockResolvedValue("active");
			const stop = vi.spyOn(host.runtime, "stopChannel").mockResolvedValue();
			for (const query of ["", "?runId=prior"])
				expect((await guest(`${root}/stop${query}`, { headers, method: "POST" })).status).toBe(409);
			expect(stop).not.toHaveBeenCalled();
			expect((await guest(`${root}/stop?runId=active`, { headers, method: "POST" })).status).toBe(200);
			expect(stop).toHaveBeenCalledWith(chat.id, "active");
			stop.mockRestore();
			current.mockRestore();
			const racing = await Promise.all([toggle("DELETE"), toggle("DELETE")]);
			expect(racing.map((r) => r.status)).toEqual([200, 200]);
			await expect(guest(root, { headers })).rejects.toThrow();
			expect((await (await owner(route)).json()).members.map((m: { name: string }) => m.name)).toEqual(["Private"]);
			expect((await owner(`${route}?online=1`, { name: "Closed", role: "viewer" })).status).toBe(409);
			expect((await invite("Sam", false)).origin).toBe(phone.origin);

			expect((await toggle("POST")).status).toBe(200);
			await invite("Temporary", true);
			await writeFile(`${record}.stop`, "");
			await expect.poll(async () => (await (await owner(route)).json()).members.length).toBe(2);
			expect((await (await owner("/api/devices")).json()).guestLinks).toBeUndefined();
			expect((await invite("Temporary", false)).origin).toBe(phone.origin);
		} finally {
			vi.unstubAllEnvs();
			await host.close();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it("revokes temporary guests left by an interrupted host before accepting requests", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-links-restart-"));
	let host = await createTomeServer({ dataDir, port: 0 });
	try {
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		for (const name of ["private", "temporary"])
			await host.db.sqlite.run(
				"INSERT INTO tome_app_members(id,name,channel_id,role,expires) VALUES(?,?,?,'viewer',?)",
				name,
				name,
				chat.id,
				Date.now() + 60000,
			);
		await host.db.sqlite.run("INSERT INTO tome_app_temporary_members VALUES('temporary')");
		await host.close();
		host = await createTomeServer({ dataDir, port: 0 });
		expect(await host.db.sqlite.all("SELECT name FROM tome_app_members")).toEqual([{ name: "private" }]);
		expect(await host.db.sqlite.all("SELECT * FROM tome_app_temporary_members")).toEqual([]);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("closes a link started during shutdown and never accepts its stale address", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-guest-shutdown-"));
	const db = await TomeDb.open(dataDir);
	const exited = Promise.withResolvers<void>();
	const shutdown = vi.fn(async () => exited.resolve());
	const origin = "https://guest.example";
	const tunnel = vi
		.spyOn(phoneTunnel, "temporaryTunnel")
		.mockResolvedValue({ origin, active: () => true, close: shutdown, exited: exited.promise });
	const links = new GuestLinks(
		db.sqlite,
		async () => false,
		() => {},
	);
	try {
		const starting = links.start();
		await Promise.all([starting, links.close()]);
		expect(shutdown).toHaveBeenCalledOnce();
		expect(links.origin).toBeUndefined();
		expect(() => links.invite(origin, "member")).toThrow("Temporary sharing ended");
	} finally {
		tunnel.mockRestore();
		await links.close();
		await db.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it("closes the guest listener and retries lost revocations without logging private details", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-guest-retry-"));
	const db = await TomeDb.open(dataDir);
	const exited = Promise.withResolvers<void>();
	const origin = "https://guest.example";
	const close = vi.fn(async () => {});
	const tunnel = vi
		.spyOn(phoneTunnel, "temporaryTunnel")
		.mockResolvedValue({ origin, active: () => true, close, exited: exited.promise });
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const disconnected = vi.fn();
	const links = new GuestLinks(db.sqlite, async () => false, disconnected);
	const revoke = vi
		.spyOn(links, "revokeTemporaryMembers")
		.mockRejectedValueOnce(new Error("private database details"));
	try {
		await links.start();
		links.invite(origin, "member");
		exited.resolve();
		await vi.waitFor(() => expect(warn).toHaveBeenCalled());
		expect(links.origin).toBeUndefined();
		expect(close).toHaveBeenCalledOnce();
		expect(disconnected).toHaveBeenCalledOnce();
		await links.close();
		expect(revoke).toHaveBeenCalledTimes(2);
		expect(JSON.stringify(warn.mock.calls)).not.toContain("private database details");
	} finally {
		warn.mockRestore();
		revoke.mockRestore();
		tunnel.mockRestore();
		await links.close();
		await db.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
