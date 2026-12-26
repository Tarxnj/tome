import { applySqliteMigrations } from "@tome/spine/sqlite";
import { sqliteStoreMigrations } from "../src/store/sqlite/conversation-schema.ts";
import { createApplicationTransactionScope } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { Type } from "typebox";
import { expect, it } from "vitest";
import { createDocuments, defineDocument, MemoryConversationStore, SqliteConversationStore } from "../src/index.ts";

it("rejects obsolete schema versions and prevents readers joining a write", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const writer = await SqliteConversationStore.open(db);
		const reader = await SqliteConversationStore.open(db, { readOnly: true });
		await expect(reader.transaction(async () => 42)).rejects.toThrow(/read-only/);
		await writer.transaction(async ({ sql, scope }) => {
			expect(() => reader.joinTransaction({ kind: "sqlite", owner: db, sql, scope })).toThrow(/read-only/);
		});
		await reader.close();
		await writer.close();
		await db.run("UPDATE tome_schema_version SET version = version - 1");
		await expect(SqliteConversationStore.open(db, { readOnly: true })).rejects.toThrow(/upgrade/);
	} finally {
		await db.close();
	}
});

it("upgrades version 5 without losing pending work or scanning idle conversations", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const prefix = "personal_";
		await applySqliteMigrations(db, sqliteStoreMigrations(prefix).slice(0, 5), { table: "personal_schema_version" });
		await db.exec("INSERT INTO personal_conversations(id, created_at) VALUES (1, 10), (2, 20)");
		const active = { runId: "unconfirmed", startedAt: 20, turn: 0, submissions: [], pendingDispatch: true };
		await db.run("UPDATE personal_conversations SET active_run_json = ? WHERE id = 2", JSON.stringify(active));
		const writer = await SqliteConversationStore.open(db, { prefix });
		await writer.close();
		const reader = await SqliteConversationStore.open(db, { prefix, readOnly: true });
		try {
			expect(await reader.listPendingRunDispatches()).toEqual([{ conversationId: 2, runId: "unconfirmed" }]);
			const plan = await db.all<{ detail: string }>(
				"EXPLAIN QUERY PLAN SELECT id, active_run_json FROM personal_conversations WHERE active_run_json IS NOT NULL ORDER BY id",
			);
			expect(plan.some((row) => row.detail.includes("USING INDEX"))).toBe(true);
		} finally {
			await reader.close();
		}
	} finally {
		await db.close();
	}
});

it("fences foreign task and transaction owners before executing SQL", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	try {
		const owner = {};
		await db.transaction(async (sql) => {
			const foreign = { kind: "sqlite", owner, sql } as const;
			const control = createApplicationTransactionScope(foreign);
			expect(() => store.joinTransaction({ ...foreign, scope: control.scope })).toThrow(/different SQLite/);
			await expect(store.prepareTaskDocumentStart("orphan", foreign)).rejects.toThrow(/different SQLite/);
			await expect(store.prepareTaskDocumentRetirement("orphan", foreign)).rejects.toThrow(/different SQLite/);
			control.rollback();
		});
	} finally {
		await store.close();
	}
});

it("a failed SQLite join releases the scope so a recovered counter can be used", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	try {
		await db.transaction(async (sql) => {
			const owner = { kind: "sqlite", owner: db, sql } as const;
			const control = createApplicationTransactionScope(owner);
			const join = () => store.joinTransaction({ ...owner, scope: control.scope });
			await sql.exec(
				"CREATE TEMP TRIGGER fail_counter BEFORE INSERT ON tome_counters BEGIN SELECT RAISE(ABORT, 'locked counter'); END",
			);
			await expect(join()).rejects.toThrow("locked counter");
			await sql.exec("DROP TRIGGER fail_counter");
			const handle = await join();
			expect(handle.sequence).toBeGreaterThan(0);
			control.rollback();
		});
	} finally {
		await store.close();
	}
});

it("a memory step cannot resurrect a task retired while it was preparing changes", async () => {
	const store = new MemoryConversationStore();
	const docs = createDocuments(store);
	const def = defineDocument({ name: "temporary", scope: "task", schema: Type.Integer(), initial: () => 0 });
	const scope = { kind: "memory", stage: (apply: () => void) => apply() } as const;
	const outer = createApplicationTransactionScope({ kind: "memory", owner: {} });
	const bound = { ...scope, applicationScope: outer.scope };
	try {
		await expect(store.prepareTaskDocumentStart("foreign", bound)).rejects.toThrow(/Foreign/);
		await expect(store.prepareTaskDocumentRetirement("foreign", bound)).rejects.toThrow(/Foreign/);
		await store.prepareTaskDocumentStart("work", scope);
		const h = await docs.create(def, { runId: "work" });
		const handle = await store.joinTransaction({ kind: "memory", scope: outer.scope });
		await store.prepareTaskDocumentRetirement("work", bound);
		await expect(handle.documents.read(h)).rejects.toThrow(/expired/);
		expect(await docs.read(h)).toBe(0);
		await store.prepareTaskDocumentRetirement("work", scope);
		expect(() => outer.validate()).toThrow(/lifecycle changed/);
		outer.rollback();
		await expect(docs.read(h)).rejects.toThrow(/expired/);
	} finally {
		outer.rollback();
		await store.close();
	}
});

it("releases a cancelled join and lets the next queued document writer finish", async () => {
	const store = new MemoryConversationStore();
	const docs = createDocuments(store);
	const doc = await docs.create(
		defineDocument({ name: "count", scope: "session", schema: Type.Integer(), initial: () => 0 }),
		{ sessionId: "s" },
	);
	const outer = createApplicationTransactionScope({ kind: "memory", owner: {} });
	try {
		const join = store.joinTransaction({ kind: "memory", scope: outer.scope });
		const save = docs.write(doc, 2);
		outer.rollback();
		await expect(join).rejects.toThrow(/no longer active/);
		await save;
		expect(await docs.read(doc)).toBe(2);
	} finally {
		outer.rollback();
		await store.close();
	}
});
