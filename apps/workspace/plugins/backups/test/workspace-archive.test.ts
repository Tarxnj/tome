import { expectPresent } from "../../../../../test/expect-present.ts";
import { copyFileSync, mkdtempSync, writeFileSync, rmSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { SecretBox } from "../../../src/security.js";
import { SqliteCredentialStore } from "../../../src/storage/credential-store.js";
import { TomeDb, DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";

it("inserts each archived row once during overlapping imports and preserves distinct conversations with a shared channel ID", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-archive-race-"));
	const db = await TomeDb.open(root);
	try {
		const channel = (runtimeConversationId: number) =>
			db.upsertChannelFromImport({
				id: "ch-1",
				runtimeConversationId,
				agentId: DEFAULT_AGENT_ID,
				name: "Notes",
				summary: null,
				opening: null,
				lastMessage: null,
				lastMessageRole: null,
				lastMessageAt: null,
				pinned: false,
				startedBy: "user",
				modelProvider: null,
				modelId: null,
				thinkingLevel: null,
			});
		expect((await Promise.all([channel(11), channel(11)])).sort()).toEqual([false, true]);
		expect(await channel(12)).toBe(true);
		expect((await db.getChannelByRuntimeId(11))?.id).toBe("ch-1");
		const other = await db.getChannelByRuntimeId(12);
		expect(other?.id).toMatch(/^ch-/);
		expect(other?.id).not.toBe("ch-1");
	} finally {
		await db.close();
		rmSync(root, { recursive: true, force: true });
	}
});

it("restores chat permissions and preferences, imports an older export and creates a verified backup", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-archive-"));
	const instances: TomeServerInstance[] = [];
	async function host(name: string) {
		const instance = await createTomeServer({
			dataDir: join(root, name),
			port: 0,
			useLock: false,
			webDistDir: null,
		});
		instances.push(instance);
		const request = (path: string, method = "GET", data?: unknown) =>
			fetch(instance.url + path, {
				method,
				headers: { "x-tome-token": instance.token, "content-type": "application/json" },
				body: data === undefined ? null : JSON.stringify(data),
			});
		return { instance, request };
	}
	try {
		const from = await host("from");
		for (const input of [null, [], "text", 7]) {
			expect((await from.request("/api/import", "POST", input)).status).toBe(400);
		}
		const chat = await from.instance.runtime.createChannel({ agentId: "agent-tome" });
		expect((await from.request(`/api/channels/${chat.id}`, "PATCH", { approvalMode: "ask_always" })).status).toBe(
			200,
		);
		const project = await from.instance.db.createProject({
			name: "Build",
			projectMachine: "studio",
			enabledTools: ["remote_command"],
		});
		const archive = await (await from.request("/api/export")).json();
		expect(archive.channels[0].approvalMode).toBe("ask_always");
		const newer = await host("restored");
		const res = await newer.request("/api/import", "POST", { archive });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ channelsImported: 1 });
		expect(await newer.instance.db.getAgent(project.id)).toMatchObject({
			projectMachine: "studio",
			enabledTools: ["remote_command"],
		});
		expect(await newer.instance.db.getChannel(chat.id)).toMatchObject({ approvalMode: "ask_always" });
		delete archive.channels[0].approvalMode;
		const older = await host("older");
		expect((await older.request("/api/import", "POST", { archive })).status).toBe(200);
		expect((await older.instance.db.getChannel(chat.id))?.approvalMode).toBeNull();
		const profile = await from.instance.db.createProfile({ name: "Reviewer", enabledTools: ["read"] });
		const shared = await from.instance.db.createProject({
			name: "Shared files",
			projectMachine: "",
			ownerProfileId: profile.id,
			enabledTools: ["read", "write"],
		});
		const review = await from.instance.runtime.createChannel({ agentId: shared.id, profileId: profile.id });
		const profiles = await (await from.request("/api/export")).json();
		profiles.agents.sort(
			(a: { kind: string }, b: { kind: string }) => Number(a.kind === "profile") - Number(b.kind === "profile"),
		);
		const restored = await host("profiles");
		expect((await restored.request("/api/import", "POST", { archive: profiles })).status).toBe(200);
		expect(await restored.instance.db.getAgent(shared.id)).toMatchObject({
			kind: "project",
			ownerProfileId: profile.id,
		});
		expect(await restored.instance.db.getChannel(review.id)).toMatchObject({
			profileId: profile.id,
			projectId: shared.id,
		});
		expect((await restored.instance.db.getAgent(shared.id, review.id))?.enabledTools).toEqual(["read"]);
		const backup = await (await from.request("/api/backup", "POST")).json();
		expect(backup).toMatchObject({ integrityOk: true });
		const files = await (await from.request("/api/backups")).json();
		expect(files[0]?.filename).toBe(backup.filename);
		const path = `/api/backups/${backup.filename}`;
		const bytes = Buffer.from(await (await from.request(path)).arrayBuffer());
		expect(bytes.subarray(0, 15).toString()).toBe("SQLite format 3");
		expect((await from.request(path, "DELETE")).status).toBe(200);
		expect((await from.request(path)).status).toBe(404);
	} finally {
		await Promise.all(instances.map((s) => s.close()));
		rmSync(root, { recursive: true, force: true });
	}
});

it("backs up once per UTC day to an owner-configured volume and verifies the stored snapshot", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-daily-"));
	const external = mkdtempSync(join(tmpdir(), "tome-storage-"));
	vi.stubEnv("TOME_BACKUP_DIR", external);
	try {
		const start = () => createTomeServer({ dataDir, webDistDir: null, port: 0 });
		const host = await start();
		await host.close();
		const names = readdirSync(external);
		expect(names).toHaveLength(1);
		const path = join(external, expectPresent(names[0]));
		const before = statSync(path);
		const next = await start();
		await next.close();
		expect(readdirSync(external)).toEqual(names);
		expect(statSync(path).mtimeMs).toBe(before.mtimeMs);
		const { DatabaseSync } = await import("node:sqlite");
		const copy = new DatabaseSync(path, { readOnly: true });
		try {
			expect(copy.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
			expect(copy.prepare("SELECT id FROM tome_app_agents WHERE id=?").get(DEFAULT_AGENT_ID)).toBeTruthy();
		} finally {
			copy.close();
		}
	} finally {
		vi.unstubAllEnvs();
		rmSync(dataDir, { recursive: true, force: true });
		rmSync(external, { recursive: true, force: true });
	}
});

it("reopens a downloaded snapshot with its separate key after the original host is gone", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-recovery-"));
	const source = join(root, "source");
	const target = mkdtempSync(join(root, "target-"));
	const start = (dataDir: string) => createTomeServer({ dataDir, port: 0, webDistDir: null });
	let host = await start(source);
	const request = async (path: string, body?: object) => {
		const res = await fetch(host.url + path, {
			method: body ? "POST" : "GET",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		expect(res.ok).toBe(true);
		return res;
	};
	const credentials = (dir: string) => new SqliteCredentialStore(host.db.sqlite, new SecretBox(dir));
	try {
		const chat = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
		const path = `/api/channels/${chat.id}/notes`;
		const { id } = await (await request(path, { action: "create", title: "Release" })).json();
		await request(path, { action: "add", id, revision: 1, text: "Before backup" });
		const credential = { type: "api_key", key: "fixture-only" } as const;
		await credentials(source).modify("fixture", async () => credential);
		const { filename } = await (await request("/api/backup", {})).json();
		const bytes = Buffer.from(await (await request(`/api/backups/${filename}`)).arrayBuffer());
		expect(bytes.includes(credential.key)).toBe(false);
		await request(path, { action: "add", id, revision: 2, text: "Later change" });
		await host.close();
		writeFileSync(join(target, "tome.sqlite"), bytes, { mode: 0o600 });
		copyFileSync(join(source, "master.key"), join(target, "master.key"));
		rmSync(source, { recursive: true });
		host = await start(target);
		expect(await (await request(path)).json()).toMatchObject([
			{ id, title: "Release", revision: 2, access: "private", notes: [{ text: "Before backup" }] },
		]);
		expect(await credentials(target).read("fixture")).toEqual(credential);
	} finally {
		await host.close();
		rmSync(root, { recursive: true, force: true });
	}
});

it("prevents a replacement key from overwriting credentials restored without the master key", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-key-"));
	const db = await TomeDb.open(root);
	try {
		const original = new SqliteCredentialStore(db.sqlite, new SecretBox(root));
		const secret = { type: "api_key", key: "fixture-only" } as const;
		await original.modify("fixture", async () => secret);
		const wrong = new SqliteCredentialStore(db.sqlite, new SecretBox(join(root, "replacement")));
		await expect(wrong.read("fixture")).rejects.toThrow(/master.key/);
		await expect(wrong.modify("fixture", async () => ({ ...secret, key: "changed" }))).rejects.toThrow(/master.key/);
		expect(await original.read("fixture")).toEqual(secret);
	} finally {
		await db.close();
		rmSync(root, { recursive: true, force: true });
	}
});
