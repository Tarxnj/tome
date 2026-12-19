import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import { openObservedSqliteDatabase } from "../src/sqlite/observation.ts";

describe("SQLite read-lock avoidance and group commit", () => {
	it("rejects the entire batch if SQLite rolls back its savepoint, then resumes on a clean transaction", async () => {
		const db = await openNodeSqliteDatabase(":memory:", { groupCommit: { maxDelayMs: 0, maxBatchSize: 2 } });
		try {
			await db.exec("CREATE TABLE log (id INTEGER PRIMARY KEY)");
			const insert = (id: number) => db.transaction((tx) => tx.run("INSERT OR ROLLBACK INTO log VALUES (?)", id));
			const failed = await Promise.allSettled([insert(1), insert(1)]);
			expect(failed.map((result) => result.status)).toEqual(["rejected", "rejected"]);
			expect(await db.all("SELECT * FROM log")).toEqual([]);
			await Promise.all([insert(2), insert(3)]);
			expect(await db.all("SELECT id FROM log ORDER BY id")).toEqual([{ id: 2 }, { id: 3 }]);
		} finally {
			await db.close();
		}
	});

	it("rejects every acknowledgement when a deferred constraint fails at commit", async () => {
		const db = await openNodeSqliteDatabase(":memory:", { groupCommit: { maxDelayMs: 0, maxBatchSize: 2 } });
		try {
			await db.exec(
				"PRAGMA foreign_keys=ON; CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(id INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED)",
			);
			const save = (id: number) => db.transaction((tx) => tx.run("INSERT INTO child VALUES(?)", id));
			const add = () => db.transaction((tx) => tx.run("INSERT INTO parent VALUES(1)"));
			expect((await Promise.allSettled([add(), save(2)])).map((r) => r.status)).toEqual(["rejected", "rejected"]);
			expect(await db.all("SELECT * FROM parent")).toEqual([]);
			await Promise.all([save(1), add()]);
			expect(await db.all("SELECT * FROM child")).toEqual([{ id: 1 }]);
		} finally {
			await db.close();
		}
	});

	it("finishes the last queued commit before an otherwise idle Node process exits", () => {
		const source = new URL("../src/sqlite/node.ts", import.meta.url);
		const result = spawnSync(
			process.execPath,
			[
				"--input-type=module",
				"-e",
				`
			import { openNodeSqliteDatabase } from ${JSON.stringify(source.href)};
			const db=await openNodeSqliteDatabase(":memory:",{groupCommit:{maxDelayMs:20}});
			const value=await db.transaction(tx=>tx.get("SELECT 7 AS n"));
			console.log(value.n);
			await db.close();
		`,
			],
			{ encoding: "utf8", timeout: 3500 },
		);
		expect(result.status, result.stderr).toBe(0);
		expect(result.stdout.trim()).toBe("7");
	});

	it("keeps each grouped transaction in its caller's async context", async () => {
		const request = new AsyncLocalStorage<string>();
		const db = await openNodeSqliteDatabase(":memory:", { groupCommit: { maxDelayMs: 0 } });
		try {
			const save = (id: string) =>
				request.run(id, () =>
					db.transaction(async (tx) => {
						await tx.get("SELECT 1");
						return request.getStore();
					}),
				);
			expect(await Promise.all([save("a"), save("b")])).toEqual(["a", "b"]);
			expect(db.groupCommitStats.batches).toBe(1);
		} finally {
			await db.close();
		}
	});

	it("collects zero-delay writes across promise continuations in the same turn", async () => {
		const db = await openNodeSqliteDatabase(":memory:", { groupCommit: { maxDelayMs: 0 } });
		try {
			await db.exec("CREATE TABLE log (id INTEGER PRIMARY KEY)");
			const first = db.transaction((tx) => tx.run("INSERT INTO log VALUES (1)"));
			await Promise.resolve();
			const second = db.transaction((tx) => tx.run("INSERT INTO log VALUES (2)"));
			await Promise.all([first, second]);
			expect(db.groupCommitStats).toEqual({ batches: 1, transactions: 2 });
			expect(await db.all("SELECT id FROM log ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
		} finally {
			await db.close();
		}
	});

	it("rejects every grouped write when another writer blocks BEGIN and accepts the next batch", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-group-busy-"));
		const path = join(dir, "db.sqlite");
		const db = await openNodeSqliteDatabase(path, {
			busyTimeoutMs: 0,
			groupCommit: { maxBatchSize: 2, maxDelayMs: 0 },
		});
		const lock = new DatabaseSync(path);
		let entered = 0;
		const run = () => db.transaction(async () => ++entered);
		try {
			lock.exec("BEGIN IMMEDIATE");
			const blocked = await Promise.allSettled([run(), run()]);
			expect(blocked).toMatchObject([
				{ status: "rejected", reason: { errcode: 5 } },
				{ status: "rejected", reason: { errcode: 5 } },
			]);
			expect(entered).toBe(0);
			lock.exec("ROLLBACK");
			expect(await run()).toBe(1);
			expect(db.groupCommitStats.transactions).toBe(1);
		} finally {
			lock.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	}, 5000);

	it("allows concurrent reads and readObservation while another connection holds a write transaction", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-read-lock-"));
		const dbPath = join(dir, "state.sqlite");
		try {
			const writerRaw = await openNodeSqliteDatabase(dbPath, { busyTimeoutMs: 200 });
			const writer = await openObservedSqliteDatabase(writerRaw);
			await writer.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)");
			await writer.run("INSERT INTO items (id, label) VALUES (1, 'initial')");

			const readerRaw = await openNodeSqliteDatabase(dbPath, { busyTimeoutMs: 200 });
			const reader = await openObservedSqliteDatabase(readerRaw);
			try {
				const writerHoldingLock = Promise.withResolvers<void>();
				const releaseWriter = Promise.withResolvers<void>();

				const writeTx = writer.transaction(async (tx) => {
					await tx.run("INSERT INTO items (id, label) VALUES (2, 'uncommitted')");
					writerHoldingLock.resolve();
					await releaseWriter.promise;
				});

				await writerHoldingLock.promise;

				const row = await reader.get<{ id: number; label: string }>("SELECT id, label FROM items WHERE id = 1");
				expect(row).toEqual({ id: 1, label: "initial" });

				const rows = await reader.all<{ id: number; label: string }>("SELECT id, label FROM items ORDER BY id");
				expect(rows).toEqual([{ id: 1, label: "initial" }]);

				const snapshot = await reader.readObservation((sql) =>
					sql.all<{ id: number; label: string }>("SELECT id, label FROM items ORDER BY id"),
				);
				expect(snapshot.value).toEqual([{ id: 1, label: "initial" }]);

				releaseWriter.resolve();
				await writeTx;

				const afterRows = await reader.all<{ id: number; label: string }>(
					"SELECT id, label FROM items ORDER BY id",
				);
				expect(afterRows).toEqual([
					{ id: 1, label: "initial" },
					{ id: 2, label: "uncommitted" },
				]);
			} finally {
				await reader.close();
				await writer.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("batches concurrent write transactions with groupCommit while preserving per-transaction SAVEPOINT rollback isolation", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-group-commit-"));
		const dbPath = join(dir, "gc.sqlite");
		try {
			const db = await openNodeSqliteDatabase(dbPath, {
				groupCommit: { maxBatchSize: 16, maxDelayMs: 5 },
			});
			try {
				await db.exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
				const beforeStats = db.groupCommitStats;

				const tasks = Array.from({ length: 12 }, (_, idx) =>
					db.transaction(async (tx) => {
						await tx.run("INSERT INTO kv (k, v) VALUES (?, ?)", `key-${idx}`, idx);
						if (idx === 3 || idx === 8) {
							throw new Error(`intentional rollback ${idx}`);
						}
						return idx;
					}),
				);
				const settled = await Promise.allSettled(tasks);
				expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(10);
				expect(settled.filter((s) => s.status === "rejected")).toHaveLength(2);

				const rows = await db.all<{ k: string; v: number }>("SELECT k, v FROM kv ORDER BY v ASC");
				expect(rows.map((r) => r.v)).toEqual([0, 1, 2, 4, 5, 6, 7, 9, 10, 11]);

				const afterStats = db.groupCommitStats;
				const txDelta = afterStats.transactions - beforeStats.transactions;
				const batchDelta = afterStats.batches - beforeStats.batches;
				expect(txDelta).toBe(12);
				expect(batchDelta).toBeLessThan(txDelta);
			} finally {
				await db.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

it("flushes a full group early and persists a partial group on close", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-group-close-"));
	const path = join(dir, "events.db");
	const db = await openNodeSqliteDatabase(path, { groupCommit: { maxBatchSize: 2, maxDelayMs: 30000 } });
	try {
		await db.exec("CREATE TABLE events (id INTEGER PRIMARY KEY)");
		const add = (n: number) =>
			db.transaction(async (tx) => {
				await tx.run("INSERT INTO events VALUES (?)", n);
			});
		await Promise.all([add(1), add(2)]);
		expect(db.groupCommitStats).toEqual({ batches: 1, transactions: 2 });
		await new Promise((resolve) => setImmediate(resolve));
		const last = add(3);
		const closing = db.close();
		await expect(add(4)).rejects.toThrow(/closed/);
		await Promise.all([last, closing]);
		const reader = new DatabaseSync(path, { readOnly: true });
		try {
			expect(reader.prepare("SELECT id FROM events ORDER BY id").all()).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
		} finally {
			reader.close();
		}
	} finally {
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
}, 5000);

it("observes writes with returning rows but leaves read pragmas and rejected cursors alone", async () => {
	const raw = await openNodeSqliteDatabase(":memory:");
	const db = await openObservedSqliteDatabase(raw);
	try {
		await db.exec("CREATE TABLE events (id INTEGER PRIMARY KEY, name TEXT)");
		const { cursor } = await db.position();
		await expect(db.readCommits({ ...cursor, revision: -1 })).rejects.toThrow(/Invalid observation cursor/);
		await expect(db.readCommits(cursor, 0)).rejects.toThrow(/positive integer/);
		expect(await db.all("PRAGMA table_info(events)")).toHaveLength(2);
		expect(await db.readCommits(cursor)).toEqual([]);
		expect(await db.get("INSERT INTO events(name) VALUES(?) RETURNING id", "one")).toMatchObject({ id: 1 });
		expect(await db.all("UPDATE events SET name=? RETURNING name", "two")).toMatchObject([{ name: "two" }]);
		const changes = await db.readCommits(cursor);
		expect(changes.map((c) => c.revision)).toEqual([cursor.revision + 1, cursor.revision + 2]);
		expect(await db.readCommits(cursor, 1)).toEqual(changes.slice(0, 1));
	} finally {
		await db.close();
	}
});
