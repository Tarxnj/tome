import { expectPresent } from "../../../../test/expect-present.ts";
import { restoreUploads } from "../../plugins/devices/server/transfer-uploads.js";
import { legacyGrants } from "../support/legacy-sharing.js";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { TomeDb, DEFAULT_AGENT_ID } from "../../src/storage/database.js";

it("initializes one database for two simultaneous callers", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-open-"));
	const workers: ChildProcess[] = [];
	try {
		const db = await openNodeSqliteDatabase(join(dir, "tome.sqlite"));
		await db.close();
		for (let i = 0; i < 2; i++) {
			workers.push(
				fork(new URL("./fixtures/database-opener.ts", import.meta.url), [dir], {
					execArgv: ["--import", "tsx"],
					stdio: ["ignore", "ignore", "inherit", "ipc"],
				}),
			);
		}
		const ready = await Promise.all(
			workers.map((worker) => once(worker, "message", { signal: AbortSignal.timeout(8_000) })),
		);
		expect(ready.map(([value]) => value)).toEqual(["ready", "ready"]);
		const results = Promise.all(
			workers.map((worker) => once(worker, "message", { signal: AbortSignal.timeout(8_000) })),
		);
		for (const worker of workers) worker.send("start");
		const expected = { agents: [DEFAULT_AGENT_ID], settings: true };
		expect((await results).map(([value]) => value)).toEqual([expected, expected]);
	} finally {
		await Promise.all(
			workers.map(async (worker) => {
				if (worker.exitCode !== null || worker.signalCode !== null) return;
				const stopped = once(worker, "exit");
				worker.kill();
				await stopped;
			}),
		);
		await rm(dir, { recursive: true, force: true });
	}
}, 20_000);

it("opens a new workspace with automatic local tools and normal WAL sync", async ({ onTestFinished }) => {
	vi.stubEnv("TOME_SQLITE_SYNCHRONOUS", undefined);
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	const dir = await mkdtemp(join(tmpdir(), "tome-defaults-"));
	const db = await TomeDb.open(dir);
	try {
		expect(await db.sqlite.get("PRAGMA journal_mode")).toEqual({ journal_mode: "wal" });
		expect(await db.sqlite.get("PRAGMA synchronous")).toEqual({ synchronous: 1 });
		expect((await db.getSettings()).askFirst).toBe(false);
		await db.updateSettings({ askFirst: true });
		await db.close();
		const reopened = await TomeDb.open(dir);
		try {
			expect((await reopened.getSettings()).askFirst).toBe(true);
			expect(await reopened.sqlite.get("PRAGMA synchronous")).toEqual({ synchronous: 1 });
		} finally {
			await reopened.close();
		}
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("upgrades personal settings without overriding policy defaults for fields added later", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-settings-upgrade-"));
	let db = await TomeDb.open(dir);
	try {
		await db.updateSettings({ theme: "dark", userName: "Sam" });
		await db.sqlite.exec(`
			DROP TABLE tome_app_setting_preferences;
			ALTER TABLE tome_app_settings DROP COLUMN code_seconds;
			ALTER TABLE tome_app_settings DROP COLUMN code_memory_mib;
			DELETE FROM tome_app_migrations WHERE id>=29;
		`);
		await db.close();
		const policyFile = join(dir, "policy.json");
		const defaults = { theme: "light", userName: "Studio", codeSeconds: 75, codeMemoryMiB: 128 };
		await writeFile(policyFile, JSON.stringify({ version: 1, scopes: { workspace: { defaults } } }));
		db = await TomeDb.open(dir, false, undefined, { policyFile });
		expect(await db.getSettings()).toMatchObject({
			theme: "dark",
			userName: "Sam",
			codeSeconds: 75,
			codeMemoryMiB: 128,
		});
		await db.updateSettings({ codeSeconds: 45 });
		await db.close();
		db = await TomeDb.open(dir, false, undefined, { policyFile });
		expect(await db.getSettings()).toMatchObject({ codeSeconds: 45, codeMemoryMiB: 128 });
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("rejects an unknown sync mode before opening the database", async ({ onTestFinished }) => {
	const dir = await mkdtemp(join(tmpdir(), "tome-sync-"));
	vi.stubEnv("TOME_SQLITE_SYNCHRONOUS", "INVALID");
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await rm(dir, { recursive: true, force: true });
	});
	await expect(TomeDb.open(dir)).rejects.toThrow("TOME_SQLITE_SYNCHRONOUS must be NORMAL or FULL");
});

it("lets another local writer finish while a settings save waits for SQLite", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-busy-"));
	const db = await TomeDb.open(dir);
	const peer = new DatabaseSync(db.dbPath);
	try {
		peer.exec("BEGIN IMMEDIATE");
		const [saved] = await Promise.all([
			db.updateSettings({ userName: "Editor" }),
			setImmediate().then(() => peer.exec("COMMIT")),
		]);
		expect(saved.userName).toBe("Editor");
		expect((await db.getSettings()).userName).toBe("Editor");
	} finally {
		peer.close();
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps chats with matching activity times in the same order when filtering", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-chat-order-"));
	const db = await TomeDb.open(dir);
	try {
		await db.sqlite.exec(`
			INSERT INTO tome_app_channels(id,runtime_conversation_id,agent_id,profile_id,name,search_text,pinned,last_message_at,created_at,updated_at)
			VALUES
				('older',1,'agent-tome','agent-tome','Review','review',0,'2026-02-01','2026-01-02','2026-02-03'),
				('newer',2,'agent-tome','agent-tome','Review','review',0,NULL,'2026-02-01','2026-02-01'),
				('pinned',3,'agent-tome','agent-tome','Review','review',1,NULL,'2026-01-01','2026-01-01'),
				('latest',4,'agent-tome','agent-tome','Review','review',0,'2026-02-02','2026-02-02','2026-02-02');
		`);
		for (const filter of [{}, { agentId: DEFAULT_AGENT_ID }, { search: "Review" }]) {
			const chats = await db.listChannels(filter);
			expect(chats.map((chat) => chat.id)).toEqual(["pinned", "latest", "newer", "older"]);
		}
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("backfills chat search on upgrade and preserves subsequent edits across restarts", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-chat-search-"));
	let db = await TomeDb.open(dir);
	try {
		const chat = await db.createChannel({
			runtimeConversationId: 1,
			agentId: DEFAULT_AGENT_ID,
			name: "Zürich",
			opening: "Souvenirs",
			summary: "École",
		});
		await db.sqlite.exec(`
			ALTER TABLE tome_app_channels DROP COLUMN search_text;
			DROP INDEX tome_app_files_recent;
			DELETE FROM tome_app_migrations WHERE id>=25;
			WITH RECURSIVE ids(i) AS (VALUES(2) UNION ALL SELECT i+1 FROM ids WHERE i<513)
			INSERT INTO tome_app_channels(id,runtime_conversation_id,agent_id,profile_id,name,last_message,created_at,updated_at)
			SELECT 'old-'||i,i,'agent-tome','agent-tome','Notebook','Résumé '||i,'2026-01-01','2026-01-01' FROM ids;
		`);
		await db.close();
		db = await TomeDb.open(dir);
		expect(await db.listChannels({ search: "zurich" })).toMatchObject([{ id: chat.id }]);
		expect(await db.listChannels({ search: "resume 513" })).toMatchObject([{ id: "old-513" }]);
		expect(await db.listChannels({ search: "ecole" })).toMatchObject([{ id: chat.id }]);
		expect(await db.listChannels({ search: "zurichecole" })).toEqual([]);
		await db.updateChannel(chat.id, { summary: "Théâtre" });
		await db.close();
		db = await TomeDb.open(dir);
		expect(await db.listChannels({ search: "ecole" })).toEqual([]);
		expect(await db.listChannels({ search: "theatre" })).toMatchObject([{ id: chat.id }]);
		expect(await db.listChannels({ search: "souvenirs" })).toMatchObject([{ id: chat.id }]);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("rejects every queued save if the shared disk commit fails and accepts a retry", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-commit-"));
	const db = await TomeDb.open(dir);
	try {
		await db.sqlite.exec(`
			CREATE TABLE parent (id INTEGER PRIMARY KEY);
			CREATE TABLE child (id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED);
		`);
		const parent = () => db.sqlite.transaction((tx) => tx.run("INSERT INTO parent VALUES (1)"));
		const child = (id: number) => db.sqlite.transaction((tx) => tx.run("INSERT INTO child VALUES (?)", id));
		const failed = await Promise.allSettled([parent(), child(2)]);
		expect(failed.map((save) => save.status)).toEqual(["rejected", "rejected"]);
		expect(await db.sqlite.all("SELECT * FROM parent")).toEqual([]);
		expect(await db.sqlite.all("SELECT * FROM child")).toEqual([]);
		await Promise.all([parent(), child(1)]);
		expect(await db.sqlite.all("SELECT id FROM child")).toEqual([{ id: 1 }]);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps one channel and one copy of its uploads on repeated creation", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-upload-"));
	const db = await TomeDb.open(dir);
	try {
		const { uploads } = await restoreUploads(db, "review", [
			{ filename: "check.txt", mimeType: "text/plain", createdAt: new Date().toISOString(), data: "T0s=" },
		]);
		const input = { runtimeConversationId: 42, agentId: DEFAULT_AGENT_ID, name: "Review", uploads };
		const chat = await db.createChannel(input);
		expect(await db.createChannel(input)).toEqual(chat);
		expect(await db.listChatFiles("check")).toMatchObject([{ channelId: chat.id, filename: "check.txt" }]);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("preserves independent profile edits made at the same time", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-edits-"));
	const db = await TomeDb.open(dir);
	try {
		await Promise.all([
			db.updateAgent(DEFAULT_AGENT_ID, { toolPolicy: "ask_always", a2aExposed: false }),
			db.updateAgent(DEFAULT_AGENT_ID, { name: "Editor" }),
		]);
		expect(await db.getAgent(DEFAULT_AGENT_ID)).toMatchObject({
			toolPolicy: "ask_always",
			a2aExposed: false,
			name: "Editor",
		});
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("preserves personal names, instructions and restricted tools on reopen", async () => {
	const dir = await mkdtemp(join(tmpdir(), "agent-reopen-"));
	let db = await TomeDb.open(dir);
	try {
		const original = expectPresent(await db.getAgent(DEFAULT_AGENT_ID));
		expect(original.name).toBe("tome");
		const name = "Helper";
		const instructions = "Keep my own instructions";
		const other = await db.createProject({ name: "Editor", instructions });
		await db.updateAgent(DEFAULT_AGENT_ID, { name, instructions, enabledTools: ["read"] });
		const chat = await db.createChannel({
			runtimeConversationId: 42,
			agentId: DEFAULT_AGENT_ID,
			name,
			startedBy: "user",
			opening: "Original chat",
			summary: "My title",
		});
		await db.close();
		db = await TomeDb.open(dir);
		expect(await db.getAgent(DEFAULT_AGENT_ID)).toMatchObject({
			name: name,
			instructions: instructions,
			enabledTools: ["read"],
		});
		expect(await db.getChannel(chat.id)).toMatchObject({ name: name, summary: "My title" });
		expect(await db.getAgent(other.id)).toMatchObject({ name: "Editor", instructions });
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("upgrades the existing notes database atomically and leaves newer schemas untouched", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-upgrade-"));
	const db = await TomeDb.open(dir);
	try {
		const chat = await db.createChannel({
			runtimeConversationId: 9,
			agentId: DEFAULT_AGENT_ID,
			name: "Original",
			startedBy: "user",
			opening: "Note",
			summary: "Note",
		});
		await db.sqlite.exec(
			legacyGrants +
				"ALTER TABLE tome_app_skills DROP COLUMN discoverable; ALTER TABLE tome_app_skills DROP COLUMN share_with_peers; DROP TABLE tome_app_resource_grants; DROP TABLE tome_app_note_grants; DROP TABLE tome_app_project_skills; DROP TABLE tome_app_discussion_readers; DELETE FROM tome_app_migrations WHERE id>=3;",
		);
		await db.sqlite.run("INSERT INTO tome_app_notebooks VALUES ('n',?,'Notes',7,'read','[]')", chat.id);
		await db.sqlite.exec("CREATE TABLE tome_app_note_grants(stale TEXT)");
		await db.close();
		await expect(TomeDb.open(dir)).rejects.toThrow(/already exists/);
		const check = await openNodeSqliteDatabase(join(dir, "tome.sqlite"));
		try {
			expect(await check.get("SELECT revision,access FROM tome_app_notebooks WHERE id='n'")).toMatchObject({
				revision: 7,
				access: "read",
			});
			expect(await check.get("SELECT id FROM tome_app_migrations WHERE id=3")).toBeUndefined();
			await check.exec("DROP TABLE tome_app_note_grants");
		} finally {
			await check.close();
		}
		const upgraded = await TomeDb.open(dir);
		try {
			expect(await upgraded.sqlite.get("SELECT revision,access FROM tome_app_notebooks WHERE id='n'")).toMatchObject(
				{
					revision: 7,
					access: "read",
				},
			);
			expect(await upgraded.sqlite.get("SELECT name FROM tome_app_migrations WHERE id=3")).toMatchObject({
				name: "note-grants",
			});
			expect(await upgraded.sqlite.get("SELECT name FROM tome_app_migrations WHERE id=4")).toMatchObject({
				name: "resource-access",
			});
			await upgraded.sqlite.exec("INSERT INTO tome_app_migrations VALUES(999,'future','test')");
		} finally {
			await upgraded.close();
		}
		await expect(TomeDb.open(dir)).rejects.toThrow("Unsupported workspace schema version");
	} finally {
		await db.close();
		await rm(dir, { force: true, recursive: true });
	}
});

it("keeps existing skills manual when upgrading a workspace and respects disabled skills", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-skills-upgrade-"));
	const db = await TomeDb.open(dir);
	try {
		const agent = await db.createProject({ name: "No skills", enabledTools: ["read"] });
		await db.updateAgent(DEFAULT_AGENT_ID, { enabledTools: ["read", "save_skill"] });
		await db.skills.upsert({
			slug: "weekly",
			title: "Weekly",
			instructions: "Prepare a summary",
			summary: "",
			agentIds: [],
		});
		await db.sqlite.exec(
			legacyGrants +
				"ALTER TABLE tome_app_skills DROP COLUMN discoverable; ALTER TABLE tome_app_skills DROP COLUMN share_with_peers; DROP TABLE tome_app_project_skills; DROP TABLE tome_app_discussion_readers; ALTER TABLE tome_app_resource_grants RENAME TO newer_grants; CREATE TABLE tome_app_resource_grants (member TEXT, extension TEXT,resource TEXT,access TEXT); DROP TABLE newer_grants; DELETE FROM tome_app_migrations WHERE id>=8;",
		);
		await db.close();
		const upgraded = await TomeDb.open(dir);
		try {
			expect(await upgraded.skills.get("weekly")).toMatchObject({ discoverable: false, shareWithPeers: false });
			expect((await upgraded.getAgent(DEFAULT_AGENT_ID))?.enabledTools).toEqual([
				"read",
				"save_skill",
				"load_skill",
			]);
			expect((await upgraded.getAgent(agent.id))?.enabledTools).toEqual(["read"]);
			expect(await upgraded.skills.discoverable(DEFAULT_AGENT_ID)).toEqual([]);
		} finally {
			await upgraded.close();
		}
	} finally {
		await db.close();
		await rm(dir, { force: true, recursive: true });
	}
});

it("upgrades SSH grants and per-chat limits together without broadening existing access", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-access-upgrade-"));
	let db = await TomeDb.open(dir);
	try {
		await db.sqlite.exec(`
			ALTER TABLE tome_app_ssh_work DROP COLUMN access;
			DROP VIEW tome_app_guest_access;
			DROP TABLE tome_app_chat_viewers;
			DELETE FROM tome_app_migrations WHERE id >= 36;
			INSERT INTO tome_app_ssh_work(machine, agents, revision, projects)
				VALUES('studio', '[]', 5, '{"project":"blocked"}');
		`);
		await db.close();
		db = await TomeDb.open(dir);
		expect(await db.sqlite.get("SELECT * FROM tome_app_ssh_work WHERE machine='studio'")).toMatchObject({
			agents: "[]",
			projects: '{"project":"blocked"}',
			revision: 5,
			access: null,
		});
		expect(await db.sqlite.all("SELECT * FROM tome_app_chat_viewers")).toEqual([]);
		expect(await db.sqlite.all("SELECT * FROM tome_app_guest_access")).toEqual([]);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});
