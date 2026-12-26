import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, it, vi } from "vitest";
import { CompactionEntry, UserEntry } from "../src/conversations/entries.ts";
import {
	TOME_STORE_ARCHIVE_FORMAT,
	exportConversationStore,
	importConversationStore,
	MemoryConversationStore,
	parseStoreArchive,
	parseStoreArchiveJsonl,
	serializeStoreArchive,
	serializeStoreArchiveJsonl,
	SqliteConversationStore,
} from "../src/store/index.ts";

const execFileAsync = promisify(execFile);
const TOME_BIN = resolve("packages/agent/bin/tome-store.mjs");

describe("ConversationStore archive export/import & tome CLI", () => {
	it("exports and imports conversations, forks, head markers, state, and usage idempotently in JSON and JSONL", async () => {
		const source = new MemoryConversationStore();
		const parent = await source.createConversation({ metadata: { title: "root" }, now: 100 });
		const [e1] = await source.appendEntries(parent.id, [
			{ kind: UserEntry.kind, model: [{ role: "user", content: "hello", timestamp: 101 }] },
		]);
		assertPresent(e1);
		const [e2] = await source.appendEntries(parent.id, [
			{
				kind: CompactionEntry.kind,
				head: e1.id,
				data: { reason: "manual" },
				model: [{ role: "user", content: "summary", timestamp: 102 }],
			},
		]);
		await source.putState(parent.id, "custom.settings", { temperature: 0.2 });
		await source.recordUsage(parent.id, "models", "test-model", {
			input: 10,
			output: 20,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 30,
			cost: { input: 0.01, output: 0.02, cacheRead: 0, cacheWrite: 0, total: 0.03 },
		});

		const fork = await source.forkConversation(parent.id, e1.id, { metadata: { title: "branch" }, now: 200 });
		await source.appendEntries(fork.id, [
			{ kind: UserEntry.kind, model: [{ role: "user", content: "forked path", timestamp: 201 }] },
		]);

		const archive = await exportConversationStore(source, { now: () => 500 });
		assert.equal(archive.format, TOME_STORE_ARCHIVE_FORMAT);
		assert.equal(archive.conversations.length, 2);

		const jsonRoundtrip = parseStoreArchive(serializeStoreArchive(archive, { pretty: true }));
		const jsonlRoundtrip = parseStoreArchive(serializeStoreArchiveJsonl(archive));
		assert.deepEqual(jsonRoundtrip, archive);
		assert.deepEqual(jsonlRoundtrip, archive);

		const tampered = { ...archive, checksum: "0".repeat(64) };
		const dest = new MemoryConversationStore();
		await assert.rejects(() => importConversationStore(dest, tampered), /checksum mismatch/i);

		const firstImport = await importConversationStore(dest, jsonlRoundtrip);
		assert.equal(firstImport.importedConversations, 2);
		assert.equal(firstImport.importedEntries, 3);
		assert.equal(firstImport.skippedExisting, 0);

		const importedParentId = expectPresent(firstImport.idMap[String(parent.id)]);
		const importedForkId = expectPresent(firstImport.idMap[String(fork.id)]);
		const importedFork = await dest.getConversation(importedForkId);
		assert.equal(importedFork?.parentId, importedParentId);
		assert.deepEqual(await dest.getState(importedParentId, "custom.settings"), { temperature: 0.2 });
		assert.equal((await dest.getUsage(importedParentId)).models["test-model"]?.totalTokens, 30);
		assert.notEqual(e2, undefined);

		const forkEntries = await dest.scanEntries({ conversationId: importedForkId, order: "ascending" }, 10);
		assert.equal(forkEntries.items.length, 2);

		const secondImport = await importConversationStore(dest, jsonlRoundtrip);
		assert.equal(secondImport.importedConversations, 0);
		assert.equal(secondImport.skippedExisting, 2);
		assert.deepEqual(secondImport.idMap, firstImport.idMap);
	});

	it("keys a restore by the actual conversations even when checksum verification is disabled", async () => {
		const source = new MemoryConversationStore();
		const chat = await source.createConversation();
		const first = await exportConversationStore(source);
		await source.putState(chat.id, "settings", { version: 2 });
		const updated = { ...(await exportConversationStore(source)), checksum: first.checksum };
		const dest = new MemoryConversationStore();
		await importConversationStore(dest, first);
		const second = await importConversationStore(dest, updated, { verifyChecksum: false });
		assert.equal(second.importedConversations, 1);
		assert.deepEqual(await dest.getState(expectPresent(second.idMap[String(chat.id)]), "settings"), { version: 2 });
		const retry = await importConversationStore(dest, updated, { verifyChecksum: false });
		assert.equal(retry.skippedExisting, 1);
		assert.deepEqual(retry.idMap, second.idMap);
	});

	it("round trips empty archives and identifies corrupt header and record lines", async () => {
		const archive = await exportConversationStore(new MemoryConversationStore());
		const empty = serializeStoreArchiveJsonl(archive);
		assert.deepEqual(parseStoreArchive(empty), archive);
		assert.throws(() => parseStoreArchive(" \n "), /Empty tome store archive/);
		assert.throws(() => parseStoreArchiveJsonl(" \r\n "), /Empty tome store JSONL archive/);
		assert.throws(() => parseStoreArchive(JSON.stringify({ ...archive, conversations: {} })), /must be an array/);
		assert.throws(() => parseStoreArchive("[]"), /Unsupported tome store archive/);
		assert.throws(() => parseStoreArchiveJsonl("null"), /Invalid tome store JSONL archive header/);
		assert.throws(() => parseStoreArchive(`${empty}null`), /Invalid tome store JSONL record at line 2/);
	});

	it("checks archive identities and values in both wire formats before importing", async () => {
		const store = new MemoryConversationStore();
		const { id } = await store.createConversation();
		await store.appendEntries(id, [{ kind: "demo", model: [{ role: "user", content: "ok", timestamp: 5 }] }]);
		const archive = await exportConversationStore(store);
		const [item] = archive.conversations;
		assertPresent(item);
		const [entry] = item.entries;
		assertPresent(entry);
		const [header] = serializeStoreArchiveJsonl(archive).split("\n");
		for (const invalid of [
			{ ...item, conversation: { ...item.conversation, id: -1 } },
			{ ...item, conversation: { ...item.conversation, createdAt: 0.5 } },
			{ ...item, entries: [{ ...entry, timestamp: 1.5 }] },
			{ ...item, entries: [{ ...entry, timestamp: Number.MAX_SAFE_INTEGER + 1 }] },
			{ ...item, entries: [{ ...entry, conversationId: id + 1 }] },
			{ ...item, entries: [{ ...entry, model: [{ role: "user", content: 2, timestamp: 5 }] }] },
			{ ...item, entries: [{ ...entry, edits: [{ target: id, action: "replace" }] }] },
			{ ...item, usage: { models: { demo: { input: 4 } }, tools: {} } },
			{ ...item, state: [{ namespace: true, value: 4 }] },
		]) {
			assert.throws(() => parseStoreArchive(JSON.stringify({ ...archive, conversations: [invalid] })), /archive/i);
			assert.throws(
				() =>
					parseStoreArchiveJsonl(`${header}\n${JSON.stringify({ type: "conversation", conversation: invalid })}`),
				/JSONL record at line 2/,
			);
		}
		const dest = new MemoryConversationStore();
		const duplicate = { ...archive, conversations: [item, item] };
		await assert.rejects(
			importConversationStore(dest, duplicate, { verifyChecksum: false }),
			/duplicate conversation/i,
		);
		assert.deepEqual((await dest.listConversations(10)).items, []);
	});

	it.each(["memory", "sqlite"])("resumes %s imports after losing a fork acknowledgement", async (backend) => {
		const source = new MemoryConversationStore();
		const root = await source.createConversation();
		const [first] = await source.appendEntries(root.id, [{ kind: UserEntry.kind, head: "self" }]);
		assert.ok(first);
		const branch = await source.forkConversation(root.id, first.id);
		await source.appendEntries(branch.id, [
			{ kind: CompactionEntry.kind, edits: [{ target: first.id, action: "omit" }] },
		]);
		const archive = await exportConversationStore(source, { conversationIds: [branch.id] });
		assert.equal(archive.conversations.length, 2);

		const db = backend === "sqlite" ? await openNodeSqliteDatabase(":memory:") : undefined;
		const dest = db ? await SqliteConversationStore.open(db) : new MemoryConversationStore();
		try {
			const initial = await dest.createConversation();
			await dest.appendEntries(initial.id, [{ kind: UserEntry.kind }]);
			const fork = dest.forkConversation.bind(dest);
			vi.spyOn(dest, "forkConversation").mockImplementationOnce(async (...args) => {
				await fork(...args);
				throw new Error("connection dropped");
			});
			await assert.rejects(importConversationStore(dest, archive), /connection dropped/);
			const resumed = await importConversationStore(dest, archive);
			assert.equal((await dest.listConversations()).items.length, 3);
			const conversationId = resumed.idMap[String(branch.id)];
			assert.ok(conversationId);
			const entries = await dest.scanEntries({ conversationId, order: "ascending" }, 10);
			assert.equal(entries.items.length, 2);
			const [head, edit] = entries.items;
			assert.ok(head);
			assert.notEqual(head.id, first.id);
			assert.equal(head.head, head.id);
			assert.equal(edit?.edits?.[0]?.target, head.id);
		} finally {
			await dest.close();
			await db?.close();
			await source.close();
		}
	});

	it("runs real tome CLI backup, export, import, and inspect commands end-to-end", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-cli-test-"));
		const srcDbPath = join(dir, "source.sqlite");
		const backupPath = join(dir, "backup.sqlite");
		const archivePath = join(dir, "export.jsonl");
		const importedDbPath = join(dir, "imported.sqlite");

		const db = await openNodeSqliteDatabase(srcDbPath);
		try {
			const store = await SqliteConversationStore.open(db);
			const conv = await store.createConversation({ metadata: { name: "cli-conv" }, now: 1000 });
			await store.appendEntries(conv.id, [
				{ kind: UserEntry.kind, model: [{ role: "user", content: "cli hello", timestamp: 1001 }] },
			]);
			await store.putState(conv.id, "cli.meta", { ok: true });
			await store.close();
		} finally {
			await db.close();
		}

		try {
			const help = await execFileAsync(process.execPath, [TOME_BIN, "--help"]);
			assert.match(help.stdout, /Usage: tome-store <command>/);

			const backed = await execFileAsync(process.execPath, [TOME_BIN, "backup", srcDbPath, backupPath]);
			const backJson = JSON.parse(backed.stdout) as { integrityOk: boolean; bytes: number };
			assert.equal(backJson.integrityOk, true);
			assert.ok(backJson.bytes > 0);

			const exported = await execFileAsync(process.execPath, [
				TOME_BIN,
				"export",
				backupPath,
				"--format",
				"jsonl",
				"--out",
				archivePath,
			]);
			const expJson = JSON.parse(exported.stdout) as { conversations: number; checksum: string };
			assert.equal(expJson.conversations, 1);
			assert.equal(expJson.checksum.length, 64);
			await assert.rejects(
				() => execFileAsync(process.execPath, [TOME_BIN, "export", backupPath, "--out", archivePath]),
				/already exists|EEXIST/i,
			);
			if (process.platform !== "win32") assert.equal((await stat(archivePath)).mode & 0o777, 0o600);

			const imported = await execFileAsync(process.execPath, [TOME_BIN, "import", importedDbPath, archivePath]);
			const impJson = JSON.parse(imported.stdout) as { importedConversations: number; importedEntries: number };
			assert.equal(impJson.importedConversations, 1);
			assert.equal(impJson.importedEntries, 1);

			const inspected = await execFileAsync(process.execPath, [TOME_BIN, "inspect", importedDbPath, "--json"]);
			const inspJson = JSON.parse(inspected.stdout) as { conversations: number; entries: number };
			assert.equal(inspJson.conversations, 1);
			assert.equal(inspJson.entries, 1);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
