import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished, vi } from "vitest";
import { openNodeJsonlDatabase } from "../src/sqlite/jsonl/node.ts";
import { NodeSqliteDatabase, openNodeSqliteDatabase, type NodeSqliteDatabaseOptions } from "../src/sqlite/node.ts";

async function temporaryPath() {
	const dir = await mkdtemp(join(tmpdir(), "tome-tx-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	return join(dir, "database");
}

it.each(["normal", "grouped", "journal"])("expires %s writes on an automatic SQLite rollback", async (mode) => {
	const db =
		mode === "journal"
			? await openNodeJsonlDatabase(await temporaryPath())
			: await openNodeSqliteDatabase(":memory:", { groupCommit: mode === "grouped" });
	onTestFinished(() => db.close());
	await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY)");
	await db.run("INSERT INTO items VALUES (1)");
	const save = db.transaction(async (tx) => {
		await tx.run("INSERT INTO items VALUES (2)");
		await expect(tx.run("INSERT OR ROLLBACK INTO items VALUES (1)")).rejects.toThrow(/UNIQUE/);
		await tx.run("INSERT INTO items VALUES (3)");
	});
	await expect(save).rejects.toThrow();
	expect(await db.all("SELECT * FROM items")).toEqual([{ id: 1 }]);
	await db.transaction(async (tx) => {
		await expect(tx.run("INSERT OR ABORT INTO items VALUES (1)")).rejects.toThrow(/UNIQUE/);
		await tx.run("INSERT INTO items VALUES (4)");
	});
	expect(await db.all("SELECT * FROM items ORDER BY id")).toEqual([{ id: 1 }, { id: 4 }]);
});

it("prevents queued and future operations from observing rows after rollback fails", async () => {
	const native = new DatabaseSync(":memory:");
	const db = new NodeSqliteDatabase(native);
	onTestFinished(() => db.close());
	await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY)");
	const exec = native.exec.bind(native);
	const rollback = new Error("Storage unavailable");
	vi.spyOn(native, "exec").mockImplementation((sql) => {
		if (sql === "ROLLBACK") throw rollback;
		exec(sql);
	});
	const reason = new Error("Stop");
	const save = db.transaction(async (tx) => {
		await tx.run("INSERT INTO items VALUES (1)");
		throw reason;
	});
	const next = db.get("SELECT * FROM items");
	await expect(save).rejects.toMatchObject({ errors: [reason, rollback] });
	await expect(next).rejects.toThrow(/rollback|closed/i);
	await expect(db.transaction(async () => 1)).rejects.toThrow(/rollback|closed/i);
	await expect(db.run("INSERT INTO items VALUES (2)")).rejects.toThrow(/rollback|closed/i);
});

it("protects reads even through returning statements and restores the previous connection setting", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY); INSERT INTO items VALUES (1)");
	await expect(db.readTransaction((tx) => tx.get("DELETE FROM items RETURNING id"))).rejects.toThrow(/readonly/i);
	await db.run("INSERT INTO items VALUES (2)");
	await db.exec("PRAGMA query_only=ON");
	expect(await db.readTransaction((tx) => tx.all("SELECT * FROM items ORDER BY id"))).toEqual([{ id: 1 }, { id: 2 }]);
	await expect(db.run("DELETE FROM items")).rejects.toThrow(/readonly/i);
});

it("pins the requested sync and batching settings before creating directories", async () => {
	const group = { maxBatchSize: 2, maxDelayMs: 10 };
	const options = { synchronous: "FULL", groupCommit: group } satisfies NodeSqliteDatabaseOptions;
	const pending = openNodeSqliteDatabase(await temporaryPath(), options);
	Object.assign(options, { synchronous: "NORMAL" });
	group.maxBatchSize = 1;
	const db = await pending;
	onTestFinished(() => db.close());
	await Promise.all([1, 2].map(() => db.transaction((tx) => tx.get("SELECT 1"))));
	expect(db.groupCommitStats).toEqual({ batches: 1, transactions: 2 });
	expect(await db.get("PRAGMA synchronous")).toEqual({ synchronous: 2 });
});

it("keeps read snapshots closed to connection changes and writes through reads", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	await db.exec("CREATE TABLE notes(k INTEGER);INSERT INTO notes VALUES(1)");
	await db.readTransaction(async (tx) => {
		expect(await tx.get("SELECT 'a;b' AS value")).toEqual({ value: "a;b" });
		await expect(tx.exec("PRAGMA query_only=OFF; DELETE FROM notes")).rejects.toThrow(/readonly/i);
		await expect(tx.get("PRAGMA query_only(OFF)")).rejects.toThrow(/readonly/i);
		await expect(tx.runCounted("DELETE FROM notes")).rejects.toThrow(/readonly/i);
		await expect(tx.all("WITH t AS (SELECT k FROM notes) DELETE FROM notes RETURNING k")).rejects.toThrow(
			/readonly/i,
		);
		expect(await tx.all("WITH t AS (SELECT k FROM notes) SELECT k FROM t")).toEqual([{ k: 1 }]);
	});
	expect(await db.get("SELECT * FROM notes")).toEqual({ k: 1 });
});

it("rejects a whole group when a failed write cannot be rolled back to its savepoint", async () => {
	const native = new DatabaseSync(":memory:");
	const db = new NodeSqliteDatabase(native, "read-write", undefined, 0, { maxBatchSize: 2, maxDelayMs: 10 });
	onTestFinished(() => db.close());
	await db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY)");
	const run = native.exec.bind(native);
	const rollback = new Error("Failed to restore savepoint");
	vi.spyOn(native, "exec").mockImplementation((sql) => {
		if (sql.startsWith("ROLLBACK TO")) throw rollback;
		run(sql);
	});
	const reason = new Error("Failed write");
	const results = await Promise.allSettled([
		db.transaction((tx) => tx.run("INSERT INTO items VALUES (1)")),
		db.transaction(async () => {
			throw reason;
		}),
	]);
	for (const result of results)
		expect(result).toMatchObject({ status: "rejected", reason: { errors: [reason, rollback] } });
	expect(await db.all("SELECT * FROM items")).toEqual([]);
	await db.transaction((tx) => tx.run("INSERT INTO items VALUES (2)"));
	expect(await db.all("SELECT * FROM items")).toEqual([{ id: 2 }]);
});

it.each([false, true])(
	"stops admission when close starts, preserving accepted work (batching %s)",
	async (batching) => {
		const path = await temporaryPath();
		const db = await openNodeSqliteDatabase(path, {
			groupCommit: batching && { maxBatchSize: 2, maxDelayMs: 10_000 },
		});
		await db.exec("CREATE TABLE changes (id INTEGER PRIMARY KEY)");
		const add = (id: number) =>
			db.transaction(async (tx) => {
				await tx.run("INSERT INTO changes VALUES (?)", id);
			});
		const accepted = [add(1), add(2), add(3)];
		const closing = db.close();
		const late = await Promise.allSettled([
			db.run("INSERT INTO changes VALUES (4)"),
			add(5),
			db.get("SELECT * FROM changes"),
			db.readTransaction((tx) => tx.all("SELECT * FROM changes")),
			db.exec("DELETE FROM changes WHERE id=2"),
		]);
		await Promise.all([...accepted, closing, db.close()]);
		for (const op of late)
			expect(op).toMatchObject({
				status: "rejected",
				reason: expect.objectContaining({ message: expect.stringMatching(/closed/i) }),
			});
		const reader = await openNodeSqliteDatabase(path, { mode: "read-only" });
		onTestFinished(() => reader.close());
		expect(await reader.all("SELECT id FROM changes ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
	},
);

it.each(["normal", "batch"])(
	"rejects reentrant %s calls before they can wait on their own transaction",
	async (mode) => {
		const db = await openNodeSqliteDatabase(":memory:", { groupCommit: mode === "batch" });
		onTestFinished(() => db.close());
		await db.exec("CREATE TABLE messages(id INTEGER)");
		const gate = Promise.withResolvers<void>();
		const after = Promise.withResolvers<unknown>();
		const results = await db.transaction(async (tx) => {
			await tx.get("SELECT 1");
			const attempts = Promise.allSettled([
				db.get("SELECT 1"),
				db.run("INSERT INTO messages VALUES (2)"),
				db.transaction(async () => {}),
				db.readTransaction(async () => {}),
				db.close(),
			]);
			after.resolve(gate.promise.then(() => db.all("SELECT * FROM messages")));
			return Promise.race([attempts, new Promise<"blocked">((r) => setImmediate(() => r("blocked")))]);
		});
		gate.resolve();
		const later = after.promise.catch(() => undefined);
		if (results === "blocked") throw new Error("Reentrant storage call was queued behind its own transaction.");
		expect(results).toHaveLength(5);
		for (const op of results)
			expect(op).toMatchObject({
				status: "rejected",
				reason: expect.objectContaining({ message: expect.stringMatching(/transaction/i) }),
			});
		expect(await later).toEqual([]);
	},
);

it.each([false, true])("queues a separate write until a read snapshot finishes (batching %s)", async (grouped) => {
	const db = await openNodeSqliteDatabase(":memory:", { groupCommit: grouped });
	onTestFinished(() => db.close());
	await db.exec("CREATE TABLE messages(id INTEGER)");
	let next: Promise<void> | undefined;
	await db.readTransaction(async (tx) => {
		next = db.transaction((client) => client.run("INSERT INTO messages VALUES (7)"));
		expect(await tx.all("SELECT id FROM messages")).toEqual([]);
	});
	await next;
	expect(await db.all("SELECT id FROM messages")).toEqual([{ id: 7 }]);
});

it("preserves a callback's own failure if the remaining batch also fails a deferred constraint", async () => {
	const db = await openNodeSqliteDatabase(":memory:", { groupCommit: { maxBatchSize: 2, maxDelayMs: 10000 } });
	onTestFinished(() => db.close());
	await db.exec(
		"CREATE TABLE parents(id INTEGER PRIMARY KEY);CREATE TABLE children(parent INTEGER REFERENCES parents(id) DEFERRABLE INITIALLY DEFERRED)",
	);
	const reason = Error("invalid field");
	const result = await Promise.allSettled([
		db.transaction(async (tx) => {
			await tx.run("INSERT INTO parents VALUES(1)");
			throw reason;
		}),
		db.transaction((tx) => tx.run("INSERT INTO children VALUES(1)")),
	]);
	expect(result[0]).toEqual({ status: "rejected", reason });
	expect(result[1]).toMatchObject({
		status: "rejected",
		reason: expect.objectContaining({ message: expect.stringContaining("FOREIGN KEY") }),
	});
	expect(db.groupCommitStats).toEqual({ batches: 0, transactions: 0 });
	expect(await db.all("SELECT * FROM parents")).toEqual([]);
	expect(await db.all("SELECT * FROM children")).toEqual([]);
});
it("handles trailing comments, unfinished common table expressions and non-SQL exceptions without retrying", async () => {
	const native = new DatabaseSync(":memory:");
	const db = new NodeSqliteDatabase(native, "read-write", undefined, 5000);
	onTestFinished(() => db.close());
	const query = vi.spyOn(native, "prepare").mockImplementationOnce(() => {
		throw null;
	});
	try {
		await expect(db.get("SELECT 1")).rejects.toBeNull();
		expect(query).toHaveBeenCalledOnce();
	} finally {
		query.mockRestore();
	}
	await db.readTransaction(async (tx) => {
		expect(await tx.get("SELECT 1 AS n /* ; */ ")).toEqual({ n: 1 });
		await expect(tx.get("WITH -- incomplete")).rejects.toThrow(/readonly/i);
	});
});
