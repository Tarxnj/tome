import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { DurableObjectSqliteDatabase } from "../src/sqlite/cloudflare.ts";
import { applySqliteMigrations } from "../src/sqlite/migrations.ts";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import { openObservedSqliteDatabase } from "../src/sqlite/observation.ts";

describe("sqlite reader lifecycle", () => {
	it("shares observation change listeners across wrappers on one connection and preserves parent open state on sibling close", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const writerA = await openObservedSqliteDatabase(raw);
		const writerB = await openObservedSqliteDatabase(raw, { retainRevisions: 5 });
		try {
			await writerA.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, v TEXT) STRICT");
			let notifications = 0;
			const stop = writerB.subscribeChanges(() => {
				notifications++;
			});
			await writerA.run("INSERT INTO items VALUES (1, 'a')");
			expect(notifications).toBe(1);
			stop();

			const sibling = await openObservedSqliteDatabase(writerA, { prefix: "sibling_obs_" });
			await sibling.close();
			await writerA.run("INSERT INTO items VALUES (2, 'b')");
			expect(await writerA.all("SELECT id FROM items ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
		} finally {
			await writerA.close();
		}
	});

	it("rejects writable WITH statements on read-only observation readers before executing", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const writer = await openObservedSqliteDatabase(raw);
		try {
			await writer.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, v TEXT) STRICT");
			const reader = await openObservedSqliteDatabase(raw, { readOnly: true });
			await expect(
				reader.all("WITH x AS (SELECT 1) INSERT INTO items VALUES (1, 'nope') RETURNING *"),
			).rejects.toThrow("Cannot mutate");
		} finally {
			await writer.close();
		}
	});

	it("allows read-only WITH queries calling replace() and isolates rejecting async change listeners", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const writer = await openObservedSqliteDatabase(raw);
		try {
			await writer.exec("CREATE TABLE texts (id INTEGER PRIMARY KEY, val TEXT) STRICT");
			await writer.run("INSERT INTO texts VALUES (1, 'hello')");
			const reader = await openObservedSqliteDatabase(writer, { readOnly: true });
			const snap = await reader.readObservation((sql) =>
				sql.get<{ out: string }>(
					"WITH cte AS (SELECT val FROM texts) SELECT replace(val, 'h', 'j') AS out FROM cte",
				),
			);
			expect(snap.value).toEqual({ out: "jello" });

			let called = 0;
			const listener = async () => {
				called++;
				throw new Error("async listener failure");
			};
			writer.subscribeChanges(listener);
			writer.subscribeChanges(listener);
			await writer.run("INSERT INTO texts VALUES (2, 'world')");
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(called).toBe(1);
			await reader.close();
		} finally {
			await writer.close();
		}
	});

	it("rejects non-finite or negative walAutoCheckpointPages and busyTimeoutMs before executing PRAGMA SQL", async () => {
		await expect(openNodeSqliteDatabase(":memory:", { walAutoCheckpointPages: Number.NaN })).rejects.toThrow(
			RangeError,
		);
		await expect(openNodeSqliteDatabase(":memory:", { walAutoCheckpointPages: -1 })).rejects.toThrow(RangeError);
		await expect(openNodeSqliteDatabase(":memory:", { busyTimeoutMs: Number.NaN })).rejects.toThrow(RangeError);
	});

	it("rejects multi-statement queries on read-only observation readers and ignores stale subscribeChanges disposers", async () => {
		const raw = await openNodeSqliteDatabase(":memory:");
		const writer = await openObservedSqliteDatabase(raw);
		try {
			await writer.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, v TEXT) STRICT");
			const reader = await openObservedSqliteDatabase(writer, { readOnly: true });
			await expect(reader.all("SELECT 1; DELETE FROM items")).rejects.toThrow();
			const query = `WITH [a;b] AS (SELECT 'it''s;ok' AS "a"";b") SELECT "a"";b" AS v FROM [a;b]`;
			expect(await reader.all(`${query}; -- trailing comment`)).toEqual([{ v: "it's;ok" }]);
			await expect(reader.all(`${query}; /* more */ DELETE FROM items`)).rejects.toThrow(/single SELECT/);

			let calls = 0;
			const listener = () => {
				calls++;
			};
			const off1 = writer.subscribeChanges(listener);
			off1();
			const off2 = writer.subscribeChanges(listener);
			off1();
			await writer.run("INSERT INTO items VALUES (1, 'a')");
			expect(calls).toBe(1);
			off2();
			await reader.close();
		} finally {
			await writer.close();
		}
	});

	it("honors busyTimeoutMs inside deferred read-only transactions when another connection briefly holds an exclusive lock", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-sqlite-ro-busy-"));
		const dbPath = join(dir, "db.sqlite");
		const writer = await openNodeSqliteDatabase(dbPath);
		await writer.exec("CREATE TABLE kv (id INTEGER PRIMARY KEY, v TEXT)");
		await writer.run("INSERT INTO kv VALUES (1, 'ok')");
		await writer.close();

		const locker = new DatabaseSync(dbPath);
		const reader = await openNodeSqliteDatabase(dbPath, { readOnly: true, busyTimeoutMs: 500 });
		let unlock: ReturnType<typeof setTimeout> | undefined;
		try {
			// Rollback journal mode so BEGIN EXCLUSIVE blocks readers briefly (>25ms sync slice, <500ms budget).
			locker.exec("PRAGMA journal_mode = DELETE");
			locker.exec("BEGIN EXCLUSIVE");
			unlock = setTimeout(() => {
				locker.exec("ROLLBACK");
			}, 80);
			const row = await reader.transaction((tx) => tx.get<{ v: string }>("SELECT v FROM kv WHERE id = 1"));
			expect(row).toEqual({ v: "ok" });
		} finally {
			clearTimeout(unlock);
			locker.close();
			await reader.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects DurableObjectSqliteDatabase operations after close and supports SQLite reserved migration table names", async () => {
		const storage = {
			sql: {
				exec: () => ({ next: () => ({ done: true as const }), toArray: () => [] }),
			},
			transaction: <T>(cb: () => Promise<T>) => cb(),
		};
		const doDb = new DurableObjectSqliteDatabase(storage);
		await doDb.close();
		await expect(doDb.exec("SELECT 1")).rejects.toThrow("closed");
		await expect(doDb.transaction(async () => 1)).rejects.toThrow("closed");

		const db = await openNodeSqliteDatabase(":memory:");
		try {
			await applySqliteMigrations(db, [], { table: "transaction" });
			expect(await db.get('SELECT version FROM "transaction"')).toEqual({ version: 0 });
		} finally {
			await db.close();
		}
	});
});
