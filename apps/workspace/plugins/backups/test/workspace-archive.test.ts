import * as fs from "node:fs/promises";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { computeArchiveChecksum, serializeStoreArchiveJsonl, conversationId, entryId, UserEntry } from "@tome/agent";
import {
	symlinkSync,
	linkSync,
	copyFileSync,
	mkdtempSync,
	writeFileSync,
	rmSync,
	readdirSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { insertChannel } from "../server/archive-inserts.js";
import { importTomeArchive } from "../server/archive-service.js";
import { SecretBox } from "../../../src/security.js";
import { SqliteCredentialStore } from "../../../src/storage/credential-store.js";
import { TomeDb, DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";

it("inserts each archived row once during overlapping imports and preserves distinct conversations with a shared channel ID", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-archive-race-"));
	const db = await TomeDb.open(root);
	try {
		const channel = (runtimeConversationId: number) =>
			insertChannel(db.sqlite, {
				id: "ch-1",
				runtimeConversationId,
				agentId: DEFAULT_AGENT_ID,
				name: "Notes de Zürich",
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
		expect(await db.listChannels({ search: "zurich" })).toHaveLength(2);
	} finally {
		await db.close();
		rmSync(root, { recursive: true, force: true });
	}
});

vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fs>()) }));

function archiveHosts() {
	const root = mkdtempSync(join(tmpdir(), "tome-archive-"));
	const instances: TomeServerInstance[] = [];
	onTestFinished(async () => {
		await Promise.all(instances.map((s) => s.close()));
		rmSync(root, { recursive: true, force: true });
	});
	return async (name: string) => {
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
	};
}

it("imports a chat waiting on a write as readable history without resuming its tool or approval", async () => {
	const { server, faux, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID, approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "note.md", content: "not yet" })], { stopReason: "toolUse" }),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Write the note" });
	await waitFor(async () => (await server.db.approvals.list({ status: "pending" }))[0]);
	const { data: archive } = await api("/api/export");
	const target = await archiveHosts()("history");
	const imported = await target.request("/api/import", "POST", { archive });
	expect(await imported.json()).toMatchObject({ conversationsImported: 1, channelsImported: 1 });
	const { runtime, db } = target.instance;
	expect(await db.getChannel(chat.id)).toBeDefined();
	expect(await (await target.request("/api/export")).text()).toContain("Write the note");
	expect(await runtime.isChannelRunning(chat.id)).toBe(false);
	expect(await db.approvals.list()).toEqual([]);
	expect(await db.sqlite.get("SELECT 1 FROM tome_engine_runs")).toBeUndefined();
	await expect(fs.readFile(join(db.workspacesDir, "default", "note.md"))).rejects.toMatchObject({ code: "ENOENT" });
	expect(await server.db.approvals.list({ status: "pending" })).toHaveLength(1);
});

it("ignores backup aliases on disk for listing, downloading and removal", async () => {
	const host = archiveHosts();
	const { instance, request } = await host("links");
	const { filename } = await (await request("/api/backup", "POST")).json();
	const alias = "tome-backup-link.sqlite";
	symlinkSync(filename, join(instance.db.backupsDir, alias));
	const hardLink = "tome-backup-hard-link.sqlite";
	linkSync(join(instance.db.dataDir, "master.key"), join(instance.db.backupsDir, hardLink));
	expect.soft(await (await request("/api/backups")).json()).toMatchObject([{ filename }]);
	for (const method of ["GET", "DELETE"]) {
		expect((await request("/api/backups/other.sqlite", method)).status).toBe(400);
		expect.soft((await request(`/api/backups/${alias}`, method)).status).toBe(400);
		expect.soft((await request(`/api/backups/${hardLink}`, method)).status).toBe(400);
		expect((await request("/api/backups/tome-backup-missing.sqlite", method)).status).toBe(404);
	}
	const read = vi
		.spyOn(fs, "open")
		.mockRejectedValueOnce(Object.assign(new Error("Backup read failure"), { code: "EIO" }));
	try {
		expect((await request(`/api/backups/${filename}`)).status).toBe(500);
	} finally {
		read.mockRestore();
	}
	expect((await request(`/api/backups/${filename}`)).status).toBe(200);
});

it("rejects invalid metadata and checksums before importing, then restores standalone JSONL history", async () => {
	const host = archiveHosts();
	const from = await host("source");
	await from.instance.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const data = await (await from.request("/api/export")).json();
	const to = await host("destination");
	const restore = (archive: unknown) => to.request("/api/import", "POST", { archive });
	const badDate = structuredClone(data.storeArchive);
	badDate.conversations[0].conversation.createdAt = Number.MAX_SAFE_INTEGER;
	badDate.checksum = await computeArchiveChecksum(badDate.conversations);
	for (const archive of [
		badDate,
		{ ...data, version: 9 },
		{ ...data, channels: [null] },
		{ ...data, channels: [{ runtimeConversationId: -1 }] },
		{ ...data, channels: [{ ...data.channels[0], runtimeConversationId: 999_999 }] },
		{ ...data, storeArchive: { ...data.storeArchive, checksum: "0".repeat(64) } },
	]) {
		expect.soft((await restore(archive)).status).toBe(400);
	}
	expect((await (await to.request("/api/export")).json()).storeArchive.conversations).toEqual([]);
	const response = await restore(serializeStoreArchiveJsonl(data.storeArchive));
	expect(await response.json()).toMatchObject({ conversationsImported: 1, channelsImported: 1 });
	expect((await (await to.request("/api/export")).json()).channels).toMatchObject([
		{
			agentId: DEFAULT_AGENT_ID,
			summary: `Imported conversation #${data.storeArchive.conversations[0].conversation.id}`,
		},
	]);
});

it("withholds an unrestorable export while keeping the full database backup available", async () => {
	const { instance, request } = await archiveHosts()("forward");
	const chat = await instance.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const id = conversationId(chat.runtimeConversationId);
	await instance.runtime.store.appendEntries(id, [
		{ kind: "forward", head: entryId(999_999) },
		{ kind: "reset", head: "self" },
	]);
	const response = await request("/api/export");
	expect(response.ok).toBe(false);
	expect(response.headers.has("content-disposition")).toBe(false);
	expect(await response.json()).toEqual({ error: `Archive conversation ${id} references unavailable entry 999999` });
	const backup = await request("/api/backup", "POST");
	expect(await backup.json()).toMatchObject({ integrityOk: true });
});

it("rejects a timestamp that would make the restored transcript unreadable", async () => {
	const host = archiveHosts();
	const { instance, request } = await host("source");
	const chat = await instance.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const id = conversationId(chat.runtimeConversationId);
	await instance.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "Hello" } }]);
	const archive = await (await request("/api/export")).json();
	archive.storeArchive.conversations[0].entries[0].timestamp = Number.MAX_SAFE_INTEGER;
	archive.storeArchive.checksum = await computeArchiveChecksum(archive.storeArchive.conversations);
	const to = await host("target");
	const response = await to.request("/api/import", "POST", { archive });
	expect(response.status).toBe(400);
	expect(await to.instance.db.listChannels()).toEqual([]);
});

it("refuses a workspace export when a chat has no matching history", async () => {
	const { instance, request } = await archiveHosts()("unmatched");
	await instance.db.createChannel({ agentId: DEFAULT_AGENT_ID, runtimeConversationId: 444, name: "Unbound" });
	const response = await request("/api/export");
	expect(response.ok).toBe(false);
	expect(await response.text()).toContain("444");
});

it("checks an archived branch against its fork point and restores the remapped history", async () => {
	const host = archiveHosts();
	const from = await host("source");
	const { runtime } = from.instance;
	const chat = await runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const rootId = conversationId(chat.runtimeConversationId);
	const message = (displayText: string) => ({ kind: UserEntry.kind, data: { displayText } });
	const [first, later] = await runtime.store.appendEntries(rootId, [message("Start"), message("Parent only")]);
	const boundary = expectPresent(first);
	const branch = await runtime.forkChannel(chat.id, boundary.id);
	await runtime.store.appendEntries(conversationId(branch.runtimeConversationId), [
		{ ...message("Branch only"), head: boundary.id },
	]);
	const archive = await (await from.request("/api/export")).json();
	const broken = structuredClone(archive);
	const history = broken.storeArchive;
	history.conversations[1].entries[0].head = expectPresent(later).id;
	history.checksum = await computeArchiveChecksum(history.conversations);
	const to = await host("destination");
	const dest = to.instance.runtime;
	const prior = await dest.createChannel({ agentId: DEFAULT_AGENT_ID });
	await dest.store.appendEntries(conversationId(prior.runtimeConversationId), [message("Prior")]);
	const restore = (archive: unknown) => to.request("/api/import", "POST", { archive });
	expect((await restore(broken)).status).toBe(400);
	expect(await to.instance.db.listChannels()).toMatchObject([{ id: prior.id }]);
	expect(await (await restore(archive)).json()).toMatchObject({ channelsImported: 2, entriesImported: 3 });
	const restored = expectPresent(await dest.getChannelDetail(branch.id));
	expect(restored.messages.map((item) => item.content)).toEqual(["Start", "Branch only"]);
	const id = conversationId(restored.channel.runtimeConversationId);
	const fork = expectPresent(await dest.store.getConversation(id));
	expect(fork.forkAtEntryId).not.toEqual(boundary.id);
	expect((await dest.store.findLatestHeadMarker(id))?.head).toEqual(fork.forkAtEntryId);
	expect(await (await restore(archive)).json()).toMatchObject({ channelsImported: 0, entriesImported: 0 });
});

it("checks the history graph before installing agents, commands or saved tools", async () => {
	const host = archiveHosts();
	const from = await host("from");
	const profile = await from.instance.db.createProfile({ name: "Reviewer" });
	await from.instance.runtime.createChannel({ agentId: profile.id });
	const archive = await (await from.request("/api/export")).json();
	const history = archive.storeArchive;
	history.conversations.push(history.conversations[0]);
	history.checksum = await computeArchiveChecksum(history.conversations);
	archive.skills = [{ slug: "plan", title: "Plan", instructions: "Plan.", agentIds: [profile.id] }];
	archive.savedTools = [{ name: "custom_plan", agentId: profile.id, description: "Plan", code: "return 1" }];
	const to = await host("to");
	const response = await to.request("/api/import", "POST", { archive });
	expect(response.status).toBe(400);
	expect(await response.text()).toContain("Duplicate conversation");
	const after = await (await to.request("/api/export")).json();
	expect(after).toMatchObject({ storeArchive: { conversations: [] }, skills: [], savedTools: [] });
	expect(await to.instance.db.getAgent(profile.id)).toBeUndefined();
});

it.each(["write", "commit"])("rolls back an archive on a late %s failure and retries once", async (failure) => {
	const host = archiveHosts();
	const source = await host("source");
	const profile = await source.instance.db.createProfile({ name: "Review" });
	const project = await source.instance.db.createProject({ name: "Reports", ownerProfileId: profile.id });
	const chat = await source.instance.runtime.createChannel({ agentId: project.id, profileId: profile.id });
	await source.instance.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, data: { displayText: "Keep the review" } },
	]);
	const archive = await (await source.request("/api/export")).json();
	const tool = { name: "custom_review", agentId: profile.id, description: "Review", code: "return 1" };
	archive.savedTools = [tool];
	archive.skills = [{ slug: "plan", title: "Plan", instructions: "Plan.", agentIds: [profile.id] }];

	const {
		request,
		instance: { db, runtime },
	} = await host("destination");
	const original = await runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const existing = join(db.workspacesDir, project.id);
	await fs.mkdir(existing);
	await fs.writeFile(join(existing, "notes"), "keep");
	const before = readdirSync(db.workspacesDir);
	await db.sqlite.exec(`
		CREATE TABLE failed_import (agent TEXT REFERENCES tome_app_agents(id) DEFERRABLE INITIALLY DEFERRED);
		CREATE TRIGGER reject_import AFTER INSERT ON tome_app_channels BEGIN
			${failure === "write" ? "SELECT RAISE(ABORT, 'failed import')" : "INSERT INTO failed_import VALUES ('missing')"};
		END;
	`);
	const restore = () => request("/api/import", "POST", { archive });
	const failed = await restore();
	expect(failed.status).toBe(400);
	expect(await failed.text()).toContain(failure === "write" ? "failed import" : "FOREIGN KEY");
	expect.soft(readdirSync(db.workspacesDir)).toEqual(before);
	expect.soft(await db.getAgent(profile.id)).toBeUndefined();
	expect.soft(await db.getAgent(project.id)).toBeUndefined();
	expect.soft(runtime.savedTools).toEqual([]);
	const after = await (await request("/api/export")).json();
	expect.soft(after).toMatchObject({ channels: [{ id: original.id }], savedTools: [], skills: [] });
	expect.soft(after.storeArchive.conversations).toHaveLength(1);

	await db.sqlite.exec("DROP TRIGGER reject_import; DROP TABLE failed_import");
	expect(await (await restore()).json()).toMatchObject({
		agentsImported: 2,
		entriesImported: 1,
		savedToolsImported: 1,
		skillsImported: 1,
		channelsImported: 1,
		conversationsImported: 1,
	});
	expect(runtime.savedTools).toEqual([tool]);
	expect(await (await restore()).json()).toMatchObject({
		agentsImported: 0,
		entriesImported: 0,
		savedToolsImported: 0,
		skillsImported: 0,
		channelsImported: 0,
		conversationsImported: 0,
	});
	expect(await db.listChannels()).toHaveLength(2);
	expect((await runtime.getChannelDetail(chat.id))?.messages[0]?.content).toBe("Keep the review");
	expect(await fs.readFile(join(existing, "notes"), "utf8")).toBe("keep");
});

it("keeps the successful import's folder when an overlapping restore hits a file", async () => {
	const {
		instance: { db, runtime },
		request,
	} = await archiveHosts()("folders");
	const archive = await (await request("/api/export")).json();
	const project = { id: "team", name: "Team" };
	const blocked = join(db.workspacesDir, "blocker");
	await fs.writeFile(blocked, "keep");
	const merge = (agents: { id: string; name: string }[]) =>
		importTomeArchive(db, runtime.store, { ...archive, agents });
	await Promise.all([
		expect(merge([project, { id: "blocker", name: "Blocked" }])).rejects.toThrow("folder"),
		expect(merge([project])).resolves.toMatchObject({ agentsImported: 1 }),
	]);
	const saved = expectPresent(await db.getAgent(project.id));
	expect((await fs.stat(saved.workspaceDir)).isDirectory()).toBe(true);
	expect(await fs.readFile(blocked, "utf8")).toBe("keep");
});

it("keeps a file added to an import folder during rollback and reports both failures", async () => {
	const {
		instance: { db, runtime },
		request,
	} = await archiveHosts()("rollback");
	const archive = await (await request("/api/export")).json();
	const folder = join(db.workspacesDir, "team");
	const file = join(folder, "local-note");
	await fs.writeFile(join(db.workspacesDir, "blocker"), "keep");
	using warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const get = db.sqlite.get.bind(db.sqlite);
	// A background read can run before rollback checks whether this directory is still in use.
	using _check = vi.spyOn(db.sqlite, "get").mockImplementation(async (sql, ...params) => {
		const row = await get(sql, ...params);
		if (params[0] === folder) await fs.writeFile(file, "keep", { flag: "wx" });
		return row;
	});
	const agents = [
		{ id: "team", name: "Team" },
		{ id: "blocker", name: "Blocked" },
	];
	await expect(importTomeArchive(db, runtime.store, { ...archive, agents })).rejects.toThrow(
		"separate workspace folder",
	);
	expect(warning).toHaveBeenCalledWith(expect.stringContaining("import folder"));
	expect(await fs.readFile(file, "utf8")).toBe("keep");
	expect(await db.getAgent("team")).toBeUndefined();
});

it("refuses to merge an archive across two workspace databases", async () => {
	const host = archiveHosts();
	const from = await host("source");
	await from.instance.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const archive = await (await from.request("/api/export")).json();
	const left = await host("left");
	const right = await host("right");
	await expect(importTomeArchive(left.instance.db, right.instance.runtime.store, archive)).rejects.toThrow(
		"workspace",
	);
	expect(await left.instance.db.listChannels()).toEqual([]);
	expect((await (await right.request("/api/export")).json()).storeArchive.conversations).toEqual([]);
});

it("does not partially restore a project chat when its profile cannot be resolved", async () => {
	const host = archiveHosts();
	const from = await host("from");
	const project = await from.instance.db.createProject({ name: "Archive", projectMachine: "" });
	await from.instance.runtime.createChannel({ agentId: project.id });
	const data = await (await from.request("/api/export")).json();
	const to = await host("to");
	for (const [fields, message] of [
		[{ profileId: "absent" }, "Missing profile"],
		[{ profileId: project.id }, "Missing profile"],
		[{ agentId: "absent" }, "Missing agent"],
		[{ agentId: DEFAULT_AGENT_ID, profileId: project.id }, "Missing profile"],
	] as const) {
		const channels = [{ ...data.channels[0], ...fields }];
		const response = await to.request("/api/import", "POST", { archive: { ...data, channels } });
		expect(response.status).toBe(400);
		expect(await response.text()).toContain(message);
		const after = await (await to.request("/api/export")).json();
		expect.soft(after.storeArchive.conversations).toHaveLength(0);
		expect.soft(await to.instance.db.getAgent(project.id)).toBeUndefined();
	}
	const retry = await to.request("/api/import", "POST", { archive: data });
	expect(await retry.json()).toMatchObject({ channelsImported: 1, conversationsImported: 1, agentsImported: 1 });
});

it("restores chat permissions and preferences, imports an older export and creates a verified backup", async () => {
	const host = archiveHosts();
	const from = await host("from");
	for (const input of [null, [], "text", 7]) {
		expect((await from.request("/api/import", "POST", input)).status).toBe(400);
	}
	const chat = await from.instance.runtime.createChannel({ agentId: "agent-tome" });
	const configured = await from.request(`/api/channels/${chat.id}`, "PATCH", { approvalMode: "ask_always" });
	expect(configured.status).toBe(200);
	expect(
		(
			await from.request(`/api/channels/${chat.id}`, "PATCH", {
				archived: true,
				ifUpdatedAt: (await configured.json()).updatedAt,
			})
		).status,
	).toBe(200);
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
	expect(await newer.instance.db.getChannel(chat.id)).toMatchObject({ approvalMode: "ask_always", archived: true });
	delete archive.channels[0].approvalMode;
	delete archive.channels[0].archived;
	const older = await host("older");
	expect((await older.request("/api/import", "POST", { archive })).status).toBe(200);
	expect((await older.instance.db.getChannel(chat.id))?.approvalMode).toBeNull();
	expect((await older.instance.db.getChannel(chat.id))?.archived).toBeFalsy();
	const profile = await from.instance.db.createProfile({ name: "Reviewer", enabledTools: ["read"] });
	const shared = await from.instance.db.createProject({
		name: "Shared files",
		projectMachine: "",
		ownerProfileId: profile.id,
		enabledTools: ["read", "write"],
	});
	const review = await from.instance.runtime.createChannel({ agentId: shared.id, profileId: profile.id });
	await from.instance.db.updateAgent(profile.id, { instructionFiles: "root" });
	await from.instance.db.updateAgent(shared.id, { instructionFiles: "parents" });
	const profiles = await (await from.request("/api/export")).json();
	profiles.agents.sort(
		(a: { kind: string }, b: { kind: string }) => Number(a.kind === "profile") - Number(b.kind === "profile"),
	);
	const restored = await host("profiles");
	expect((await restored.request("/api/import", "POST", { archive: profiles })).status).toBe(200);
	expect((await restored.instance.db.getAgent(profile.id))?.instructionFiles).toBe("root");
	expect(await restored.instance.db.getAgent(shared.id)).toMatchObject({
		instructionFiles: "workspace",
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

it("reports an invalid scheduled destination without placing a snapshot inside the source", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-storage-"));
	const destination = join(dataDir, "backups");
	vi.stubEnv("TOME_BACKUP_DIR", destination);
	const warning = vi.spyOn(process, "emitWarning");
	try {
		const host = await createTomeServer({ dataDir, webDistDir: null, port: 0 });
		await host.close();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("outside the host data directory"));
		expect(readdirSync(destination)).toEqual([]);
	} finally {
		warning.mockRestore();
		vi.unstubAllEnvs();
		rmSync(dataDir, { recursive: true, force: true });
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

it("does not merge distinct imported profiles or attach history to another project's folder", async () => {
	const host = archiveHosts();
	const from = await host("source");
	const profile = await from.instance.db.createProfile({ name: "Writer" });
	await from.instance.runtime.createChannel({ agentId: profile.id });
	const to = await host("target");
	const data = await (await from.request("/api/export")).json();
	const input = data.agents.find((row: { id: string }) => row.id === profile.id);
	const first = { ...input, id: "team_a", name: "First" };
	const channel = { ...data.channels[0], agentId: first.id, profileId: first.id };
	const cases = [
		{
			agents: [first, { ...first, id: "team/a", name: "Second" }],
			channels: [{ ...channel, agentId: "team/a", profileId: "team/a" }],
		},
		{ agents: [first, { ...first, name: "Second" }], channels: [channel] },
		{ agents: [first, { ...first, id: "TEAM_A" }], channels: [channel] },
		{
			agents: [{ ...first, kind: "project", ownerProfileId: "missing" }],
			channels: [{ ...channel, profileId: DEFAULT_AGENT_ID }],
		},
		{ agents: [first], channels: [channel, channel] },
	];
	for (const fields of cases) {
		const archive = { ...data, ...fields };
		const response = await to.request("/api/import", "POST", { archive });
		expect.soft(response.status).toBe(400);
		expect.soft(await to.instance.db.getAgent(first.id)).toBeUndefined();
		expect.soft(await to.instance.db.listChannels()).toEqual([]);
	}
	const conflict = await to.instance.db.createProject({ name: "Unrelated" });
	const archive = { ...data, agents: [{ ...first, id: conflict.id }], channels: [] };
	const response = await to.request("/api/import", "POST", { archive });
	expect(response.status).toBe(400);
	expect(await response.text()).toContain("assignment differs");
});

it("refuses a new agent whose folder already belongs to the workspace owner", async () => {
	const { request, instance } = await archiveHosts()("owner");
	const archive = await (await request("/api/export")).json();
	archive.agents = [{ id: "default", name: "Unrelated" }];
	const response = await request("/api/import", "POST", { archive });
	expect(response.status).toBe(400);
	expect(await instance.db.getAgent("default")).toBeUndefined();
});

it("skips incomplete optional archive entries without granting access to a saved skill", async () => {
	const host = archiveHosts();
	const { request, instance } = await host("optional");
	const data = await (await request("/api/export")).json();
	const archive = {
		...data,
		agents: [{ id: "blank", name: " " }],
		skills: [{ slug: "skip", title: "Title", instructions: " ", agentIds: [] }],
	};
	const response = await request("/api/import", "POST", { archive });
	expect(response.status).toBe(200);
	expect(await instance.db.getAgent("blank")).toBeUndefined();
	expect(await instance.db.skills.list()).toEqual([]);
});
