import { applySqliteMigrations } from "@tome/kit/sqlite";
import { sqliteStoreMigrations } from "../src/store/sqlite/conversation-schema.ts";
import {
	createApplicationTransactionScope,
	useApplicationTransactionScope,
	type ApplicationTransactionScope,
} from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { Type } from "typebox";
import { expect, it } from "vitest";
import {
	InProcessEngine,
	createDocuments,
	defineDocument,
	MemoryConversationStore,
	SqliteConversationStore,
} from "../src/index.ts";

it.each(["commit", "rollback"])("expires a retried SQLite scope before the next attempt can %s", async (outcome) => {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	try {
		const chat = await store.createConversation();
		const transaction = db.transaction.bind(db);
		const retry = new Error("retry before commit");
		db.transaction = async (work) => {
			await expect(
				transaction(async (sql) => {
					await work(sql);
					throw retry;
				}),
			).rejects.toBe(retry);
			return transaction(work);
		};
		const scopes: ApplicationTransactionScope[] = [];
		const events: string[] = [];
		const failure = new Error("declined");
		const pending = store.transaction(async (tx) => {
			const attempt = scopes.push(tx.scope);
			const active = useApplicationTransactionScope(tx.scope);
			events.push(`start ${attempt}`);
			active.onRollback(() => events.push(`rollback ${attempt}`));
			active.afterCommit(() => events.push(`commit ${attempt}`));
			await tx.store.appendEntries(chat.id, [{ kind: `note-${attempt}` }]);
			if (attempt === 2 && outcome === "rollback") throw failure;
			return attempt;
		});
		if (outcome === "rollback") await expect(pending).rejects.toBe(failure);
		else expect(await pending).toBe(2);
		db.transaction = transaction;
		expect(events).toEqual(["start 1", "rollback 1", "start 2", `${outcome} 2`]);
		for (const scope of scopes) expect(() => useApplicationTransactionScope(scope)).toThrow(/no longer active/);
		const entries = await store.scanEntries({ conversationId: chat.id }, 10);
		expect(entries.items.map((row) => row.kind)).toEqual(outcome === "rollback" ? [] : ["note-2"]);
	} finally {
		await store.close();
	}
});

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
		await handle.documents.write(h, 5);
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

it("requires the owning store for joins, observations and transactions", async () => {
	const memory = new MemoryConversationStore();
	const db = await openNodeSqliteDatabase(":memory:");
	const sqlite = await SqliteConversationStore.open(db, { ownsDb: true });
	try {
		const onBound = async (store: unknown) => {
			if (!(store instanceof MemoryConversationStore || store instanceof SqliteConversationStore))
				throw new Error("Expected a transaction-bound store");
			expect(() => store.observationSource(async () => true)).toThrow(/owning/);
			if (store instanceof SqliteConversationStore) expect(() => store.subscribeCommits(() => {})).toThrow(/owning/);
			await expect(store.transaction(async () => true)).rejects.toThrow(/Nested/);
		};
		await memory.transaction(async (tx) => {
			const step = { kind: "memory", scope: tx.scope } as const;
			expect(await memory.joinTransaction(step)).toBe(tx);
			await onBound(tx.store);
			expect(() => tx.store.joinTransaction?.(step)).toThrow(/owning/);
			const lifecycle = { kind: "memory", stage: () => {} } as const;
			await expect(sqlite.prepareTaskDocumentStart("a", lifecycle)).rejects.toThrow(/SQLite engine/);
			await expect(sqlite.prepareTaskDocumentRetirement("a", lifecycle)).rejects.toThrow(/SQLite engine/);
		});
		await sqlite.transaction(async (tx) => {
			const step = { kind: "sqlite", owner: db, sql: tx.sql, scope: tx.scope } as const;
			await onBound(tx.store);
			expect(() => tx.store.joinTransaction?.(step)).toThrow(/owning/);
			expect(() => memory.joinTransaction(step)).toThrow(/memory step/);
			await expect(memory.prepareTaskDocumentStart("a", step)).rejects.toThrow(/in-process/);
			await expect(memory.prepareTaskDocumentRetirement("a", step)).rejects.toThrow(/in-process/);
		});
	} finally {
		await memory.close();
		await sqlite.close();
	}
});

it("restores both memory stores if a later participant fails after staging", async () => {
	const first = new MemoryConversationStore(),
		second = new MemoryConversationStore();
	const control = createApplicationTransactionScope({ kind: "memory", owner: {} });
	try {
		const step = { kind: "memory", scope: control.scope } as const;
		const a = await first.joinTransaction(step);
		const b = await second.joinTransaction(step);
		const left = await a.store.createConversation();
		const right = await b.store.createConversation();
		useApplicationTransactionScope(control.scope).stage(() => {
			throw new Error("late rejection");
		});
		control.validate();
		expect(() => control.apply()).toThrow("late rejection");
		control.rollback();
		expect(await first.getConversation(left.id)).toBeUndefined();
		expect(await second.getConversation(right.id)).toBeUndefined();
		await expect(a.store.createConversation()).rejects.toThrow(/no longer active/);
		expect((await first.createConversation()).id).toBe(left.id);
	} finally {
		control.rollback();
		await first.close();
		await second.close();
	}
});

it("rejects retirement between validation and installation without overwriting the newer memory state", async () => {
	const store = new MemoryConversationStore();
	const control = createApplicationTransactionScope({ kind: "memory", owner: {} });
	try {
		const tx = await store.joinTransaction({ kind: "memory", scope: control.scope });
		const staged = await tx.store.createConversation();
		control.validate();
		await store.prepareTaskDocumentRetirement("leaving", { kind: "memory", stage: (apply) => apply() });
		expect(() => control.apply()).toThrow(/lifecycle changed/);
		control.rollback();
		expect(await store.getConversation(staged.id)).toBeUndefined();
	} finally {
		control.rollback();
		await store.close();
	}
});

it("distinguishes a foreign transaction from a missing owner", async () => {
	const engine = new InProcessEngine();
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db, { ownsDb: true });
	const work = { runId: "new", workflow: "unused", input: null };
	try {
		await store.transaction(async (tx) => {
			expect(await engine.canOwnConversation("owner", tx.scope)).toBeUndefined();
			expect(await engine.startRunForOwnerInTransaction(tx.scope, "owner", work)).toBe(false);
			await expect(engine.startRunInTransaction(tx, work)).rejects.toThrow(/memory transaction/);
		});
	} finally {
		await engine.close();
		await store.close();
	}
});
