import { constants, DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, vi } from "vitest";
import { backupNodeSqliteDatabase, NodeSqliteDatabase, openNodeSqliteDatabase } from "../src/sqlite/node.ts";

vi.mock(import("node:fs/promises"), async (original) => {
	const fs = await original();
	return {
		...fs,
		link: vi.fn(fs.link),
		rename: vi.fn(async (from: Parameters<typeof fs.rename>[0], to: Parameters<typeof fs.rename>[1]) => {
			await new Promise<void>((resolve) => setImmediate(resolve));
			return fs.rename(from, to);
		}),
	};
});

describe("backupNodeSqliteDatabase", () => {
	it("creates a verified standalone WAL snapshot and refreshes it on overwrite", async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-sqlite-backup-"));
		const sourcePath = join(dir, "live.sqlite");
		const backupPath = join(dir, "snapshots", "backup-1.sqlite");
		const db = await openNodeSqliteDatabase(sourcePath);
		try {
			await db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT NOT NULL) STRICT");
			await db.run("INSERT INTO items (id, val) VALUES (1, 'alpha'), (2, 'beta')");

			for (const source of [sourcePath, db, `${pathToFileURL(sourcePath).href}?mode=ro`]) {
				await assert.rejects(
					backupNodeSqliteDatabase(source, sourcePath, { overwrite: true }),
					/cannot match source/,
				);
			}
			const res = await backupNodeSqliteDatabase(sourcePath, backupPath, { busyTimeoutMs: 1500 });
			assert.equal(res.integrityOk, true);
			assert.ok(res.bytes > 0);
			assert.equal(res.path, backupPath);
			if (process.platform !== "win32") assert.equal((await stat(backupPath)).mode & 0o077, 0);

			await db.run("INSERT INTO items (id, val) VALUES (3, 'gamma')");

			const snap = await openNodeSqliteDatabase(backupPath, { mode: "read-only" });
			try {
				const rows = await snap.all<{ id: number; val: string }>("SELECT id, val FROM items ORDER BY id ASC");
				assert.deepEqual(
					rows.map((r) => ({ id: r.id, val: r.val })),
					[
						{ id: 1, val: "alpha" },
						{ id: 2, val: "beta" },
					],
				);
			} finally {
				await snap.close();
			}

			await assert.rejects(() => backupNodeSqliteDatabase(sourcePath, backupPath), /already exists/);

			const unverified = await backupNodeSqliteDatabase(db, backupPath, { overwrite: true, verifyIntegrity: false });
			assert.equal(unverified.integrityOk, false);
			const res2 = await backupNodeSqliteDatabase(db, backupPath, { overwrite: true });
			assert.equal(res2.integrityOk, true);
			const snap2 = await openNodeSqliteDatabase(backupPath, { mode: "read-only" });
			try {
				const rows = await snap2.all<{ id: number; val: string }>("SELECT id, val FROM items ORDER BY id ASC");
				assert.equal(rows.length, 3);
			} finally {
				await snap2.close();
			}
		} finally {
			await db.close();
			await rm(dir, { recursive: true, force: true });
		}
	});

	it.skipIf(typeof DatabaseSync.prototype.setAuthorizer !== "function")(
		"keeps both tables on the same snapshot when a WAL writer commits during the copy",
		async () => {
			const dir = await mkdtemp(join(tmpdir(), "tome-wal-copy-"));
			const source = join(dir, "live.sqlite");
			const target = join(dir, "backup.sqlite");
			try {
				using writer = new DatabaseSync(source);
				assert.equal(writer.prepare("PRAGMA journal_mode=WAL").get()?.journal_mode, "wal");
				writer.exec(`
					CREATE TABLE orders (version INTEGER);
					CREATE TABLE stock (version INTEGER);
					INSERT INTO orders VALUES (1);
					INSERT INTO stock VALUES (1);
				`);
				const reader = new DatabaseSync(source, { readOnly: true });
				const db = new NodeSqliteDatabase(reader, "read-only");
				try {
					const remaining = new Set(["orders", "stock"]);
					reader.setAuthorizer((action, table) => {
						if (action === constants.SQLITE_INSERT && table && remaining.delete(table) && remaining.size === 0) {
							assert.ok(reader.isTransaction);
							writer.exec("BEGIN; UPDATE orders SET version = 2; UPDATE stock SET version = 2; COMMIT");
						}
						return constants.SQLITE_OK;
					});
					await backupNodeSqliteDatabase(db, target);
				} finally {
					await db.close();
				}
				const versions = (db: DatabaseSync) =>
					db
						.prepare("SELECT version FROM orders UNION ALL SELECT version FROM stock")
						.all()
						.map((row) => row.version);
				assert.deepEqual(versions(writer), [2, 2]);
				using snapshot = new DatabaseSync(target, { readOnly: true });
				assert.deepEqual(versions(snapshot), [1, 1]);
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		},
	);
});

it("preserves the original backup failure and warns if a staging file cannot be removed", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-sqlite-backup-"));
	const db = await openNodeSqliteDatabase(":memory:");
	const dest = join(dir, "copy.sqlite");
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const sql = vi.spyOn(db, "exec").mockImplementationOnce(async () => {
		const [stage] = await readdir(dir);
		assert.ok(stage);
		assert.ok(stage.startsWith("copy.sqlite.tmp-"));
		await rm(join(dir, stage));
		await mkdir(join(dir, stage));
		throw new Error("Snapshot failed");
	});
	try {
		await assert.rejects(backupNodeSqliteDatabase(db, dest), /Snapshot failed/);
		assert.equal(warning.mock.calls.length, 1);
		assert.match(String(warning.mock.calls[0]?.[0]), /remove.*backup/);
		assert.equal((await readdir(dir)).includes("copy.sqlite"), false);
	} finally {
		warning.mockRestore();
		sql.mockRestore();
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it.each(["hard link", "no hard links"])(
	"publishes only the winning backup when two writers compete (%s)",
	async (mode) => {
		if (mode === "no hard links") {
			const barrier = Promise.withResolvers<void>();
			let count = 0;
			vi.mocked(link).mockImplementation(async () => {
				if (++count === 2) barrier.resolve();
				await barrier.promise;
				throw Object.assign(new Error("no hard links"), { code: "ENOTSUP" });
			});
		}
		const dir = await mkdtemp(join(tmpdir(), "tome-snapshot-race-"));
		const target = join(dir, "backup.sqlite");
		const writers = await Promise.all([openNodeSqliteDatabase(":memory:"), openNodeSqliteDatabase(":memory:")]);
		try {
			const ready = Promise.withResolvers<void>();
			let waiting = 0;
			const results = await Promise.allSettled(
				writers.map(async (db, i) => {
					await db.exec("CREATE TABLE item(id INTEGER PRIMARY KEY)");
					await db.run("INSERT INTO item VALUES (?)", i);
					const exec = db.exec.bind(db);
					vi.spyOn(db, "exec").mockImplementation(async (sql) => {
						if (sql.startsWith("VACUUM INTO")) {
							if (++waiting === 2) ready.resolve();
							await ready.promise;
						}
						return exec(sql);
					});
					return backupNodeSqliteDatabase(db, target);
				}),
			);
			if (mode === "no hard links") assert.equal(vi.mocked(link).mock.calls.length, 2);
			const winner = results.findIndex((r) => r.status === "fulfilled");
			assert.ok(winner >= 0);
			const other = results[1 - winner];
			assert.ok(other?.status === "rejected");
			assert.match(String(other.reason), /already exists/);
			assert.deepEqual(await readdir(dir), ["backup.sqlite"]);
			const restored = await openNodeSqliteDatabase(target, { mode: "read-only" });
			try {
				assert.equal((await restored.get<{ id: number }>("SELECT id FROM item"))?.id, winner);
			} finally {
				await restored.close();
			}
		} finally {
			vi.mocked(link).mockReset();
			await Promise.all(writers.map((db) => db.close()));
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it("discards a snapshot that fails verification or cannot be published", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-backup-failure-"));
	const file = join(dir, "copy.sqlite");
	const db = await openNodeSqliteDatabase(":memory:");
	const prepare = DatabaseSync.prototype.prepare;
	let integritySql = "SELECT 'broken page' AS integrity_check";
	const native = vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
		this: DatabaseSync,
		sql: string,
	) {
		if (sql !== "PRAGMA integrity_check") return prepare.call(this, sql);
		return prepare.call(this, integritySql);
	});
	try {
		await assert.rejects(backupNodeSqliteDatabase(db, file), /integrity check failed: broken page/);
		integritySql = "SELECT 1 WHERE 0";
		await assert.rejects(backupNodeSqliteDatabase(db, file), /integrity check failed: unknown error/);
		native.mockRestore();
		vi.mocked(link).mockRejectedValueOnce(new Error("no code"));
		await assert.rejects(backupNodeSqliteDatabase(db, file), /no code/);
		const denied = Object.assign(new Error("permission denied"), { code: "EACCES" });
		vi.mocked(link).mockRejectedValueOnce(denied);
		await assert.rejects(backupNodeSqliteDatabase(db, file), denied);
		assert.deepEqual(await readdir(dir), []);
	} finally {
		native.mockRestore();
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("closes the underlying database after busy and unexpected final checkpoints", async () => {
	for (const errcode of [5, 10]) {
		const db = await openNodeSqliteDatabase(":memory:");
		const error = Object.assign(new Error("checkpoint failed"), { errcode });
		const exec = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementationOnce(() => {
			throw error;
		});
		try {
			if (errcode === 5) await db.close();
			else await assert.rejects(db.close(), error);
			await assert.rejects(db.get("SELECT 1"), /closed|not open/);
		} finally {
			exec.mockRestore();
		}
	}
});

it("protects the source and its SQLite journals even when addressed by an encoded URI", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-source-"));
	const path = join(dir, "data.sqlite");
	const db = await openNodeSqliteDatabase(path);
	try {
		await db.exec("CREATE TABLE data (value INTEGER); INSERT INTO data VALUES (42)");
		const uri = pathToFileURL(path).href.replace("/data.sqlite", "%2Fdata.sqlite");
		await assert.rejects(backupNodeSqliteDatabase(uri, path, { overwrite: true }), /cannot match source/);
		for (const suffix of ["-wal", "-shm", "-journal"]) {
			await assert.rejects(backupNodeSqliteDatabase(db, path + suffix, { overwrite: true }), /cannot match source/);
		}
		assert.equal((await db.get<{ value: number }>("SELECT value FROM data"))?.value, 42);
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});
it("leaves detached journals untouched when creating a fresh backup", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-journals-"));
	const target = join(dir, "copy.sqlite");
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		for (const suffix of ["-wal", "-shm", "-journal"]) {
			await writeFile(target + suffix, "old");
			await assert.rejects(backupNodeSqliteDatabase(db, target), /already exists/);
			assert.equal(await readFile(target + suffix, "utf8"), "old");
			assert.deepEqual(await readdir(dir), [`copy.sqlite${suffix}`]);
			await rm(target + suffix);
		}
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps the snapshot failure visible when closing its source also fails", async () => {
	const folder = await mkdtemp(join(tmpdir(), "tome-sqlite-source-"));
	const path = join(folder, "state.db");
	const closed = NodeSqliteDatabase.prototype.close;
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const closing = vi.spyOn(NodeSqliteDatabase.prototype, "close").mockImplementationOnce(async function (
		this: NodeSqliteDatabase,
	) {
		await closed.call(this);
		throw Error("cleanup failed");
	});
	try {
		new DatabaseSync(path).close();
		await assert.rejects(backupNodeSqliteDatabase(path, path), /cannot match source/);
		assert.ok(
			warn.mock.calls.some(([message]) => String(message).includes("Could not close the SQLite backup source")),
		);
	} finally {
		closing.mockRestore();
		warn.mockRestore();
		await rm(folder, { recursive: true, force: true });
	}
});
