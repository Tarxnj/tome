import { createModels } from "@tome/ai";
import initSqlite from "@sqlite.org/sqlite-wasm";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserDatabaseBusyError, openBrowserRuntime, openOpfsSqlite } from "../src/index.ts";

afterEach(() => vi.unstubAllGlobals());

async function worker() {
	const sqlite = await initSqlite();
	let held = false;
	vi.stubGlobal("FileSystemSyncAccessHandle", class {});
	vi.stubGlobal("navigator", {
		locks: {
			async request(
				name: string,
				options: { ifAvailable?: boolean },
				callback: (lock: { name: string } | null) => Promise<void>,
			) {
				if (held && options.ifAvailable) return callback(null);
				held = true;
				try {
					await callback({ name });
				} finally {
					held = false;
				}
			},
		},
	});
	const pool = {
		OpfsSAHPoolDb: class extends sqlite.oo1.DB {
			constructor() {
				super(":memory:");
			}
		},
		unpauseVfs: vi.fn(async () => {}),
		pauseVfs: vi.fn(),
	};
	const install = vi.fn(async () => pool);
	return { sqlite: Object.assign(sqlite, { installOpfsSAHPoolVfs: install }), pool, install, held: () => held };
}

it("commits, rolls back and invalidates escaped handles using SQLite WASM", async () => {
	const { sqlite, held, pool } = await worker();
	const db = await openOpfsSqlite(sqlite, { name: "notes" });
	try {
		expect(held()).toBe(true);
		await expect(openOpfsSqlite(sqlite, { name: "notes" })).rejects.toBeInstanceOf(BrowserDatabaseBusyError);
		await db.exec("CREATE TABLE notes (title TEXT PRIMARY KEY)");
		await db.run("INSERT INTO notes VALUES (?)", "a");
		expect(await db.runCounted("INSERT OR IGNORE INTO notes VALUES (?)", "a")).toBe(0);
		const escaped = await db.transaction(async (tx) => {
			await tx.run("INSERT INTO notes VALUES (?)", "b");
			expect(await tx.get("SELECT * FROM notes WHERE title=?", "b")).toMatchObject({ title: "b" });
			return tx;
		});
		await expect(escaped.run("DELETE FROM notes")).rejects.toThrow("no longer active");
		await expect(
			db.transaction(async (tx) => {
				await tx.exec("DELETE FROM notes");
				throw new Error("cancel edit");
			}),
		).rejects.toThrow("cancel edit");
		await expect(db.transaction((tx) => tx.exec("ROLLBACK"))).rejects.toThrow("ended inside");
		expect(await db.all("SELECT title FROM notes ORDER BY title")).toEqual([{ title: "a" }, { title: "b" }]);
		expect(await db.all("SELECT * FROM notes WHERE title=?", "missing")).toEqual([]);
		expect(await db.get("SELECT COUNT(*) AS count FROM notes")).toEqual({ count: 2 });
	} finally {
		await Promise.all([db.close(), db.close()]);
	}
	expect(pool.pauseVfs).toHaveBeenCalledTimes(1);
	expect(held()).toBe(false);
	await expect(db.get("SELECT 1")).rejects.toThrow("closed");
});

it("opens a runtime after transient file contention and releases ownership once on shutdown", async () => {
	const { sqlite, held, pool, install } = await worker();
	install.mockRejectedValueOnce(new DOMException("busy", "NoModificationAllowedError"));
	const host = await openBrowserRuntime({ name: "app", sqlite, runtime: { models: createModels() } });
	try {
		expect(held()).toBe(true);
		expect(await host.engine.getRun("absent")).toBeUndefined();
		expect(install).toHaveBeenCalledTimes(2);
	} finally {
		await Promise.all([host.close(), host.close()]);
	}
	expect(pool.pauseVfs).toHaveBeenCalledTimes(1);
	expect(held()).toBe(false);
});

it("rejects invalid names and releases the lock on permanent install failure", async () => {
	const { sqlite, held, install } = await worker();
	await expect(openOpfsSqlite(sqlite, { name: "../bad" })).rejects.toThrow("Invalid");
	install.mockRejectedValueOnce(new Error("storage full"));
	await expect(openOpfsSqlite(sqlite, { name: "data" })).rejects.toThrow("storage full");
	expect(install).toHaveBeenCalledTimes(1);
	expect(held()).toBe(false);
});

it("cancels a contended open without leaking ownership", async () => {
	const { sqlite, held, install } = await worker();
	const controller = new AbortController();
	const contention = Promise.withResolvers<void>();
	install.mockImplementationOnce(async () => {
		contention.resolve();
		throw new Error("createSyncAccessHandle");
	});
	const opening = openOpfsSqlite(sqlite, { name: "busy", lock: "wait", signal: controller.signal });
	await contention.promise;
	await new Promise<void>((resolve) => setImmediate(resolve));
	controller.abort(new Error("stop waiting"));
	await expect(opening).rejects.toThrow("stop waiting");
	expect(held()).toBe(false);
});

it("preserves the startup error and a failed storage release", async () => {
	const { sqlite, pool } = await worker();
	const failure = new Error("pause failed");
	pool.pauseVfs.mockImplementationOnce(() => {
		throw failure;
	});
	await expect(
		openBrowserRuntime({
			name: "broken",
			sqlite,
			runtime: { models: createModels() },
			engine: { defaultStepTimeoutMs: -1 },
		}),
	).rejects.toMatchObject({ errors: [expect.any(RangeError), failure] });
	expect(pool.pauseVfs).toHaveBeenCalledTimes(1);
});

it("refuses a read-only runtime and a browser tab before acquiring the worker lock", async () => {
	const { sqlite, install } = await worker();
	await expect(
		Reflect.apply(openBrowserRuntime, undefined, [{ name: "data", sqlite, engine: { readOnly: true } }]),
	).rejects.toThrow(/writable storage/);
	vi.stubGlobal("document", {});
	await expect(openOpfsSqlite(sqlite, { name: "data" })).rejects.toThrow(/dedicated worker/);
	expect(install).not.toHaveBeenCalled();
});

it("reports both a failed open and the failure to relinquish file access", async () => {
	const { sqlite, held, pool } = await worker();
	const cancel = new AbortController();
	const reason = new Error("cancelled while installing");
	const pause = new Error("pause failed");
	pool.unpauseVfs.mockImplementationOnce(async () => cancel.abort(reason));
	pool.pauseVfs.mockImplementationOnce(() => {
		throw pause;
	});
	await expect(openOpfsSqlite(sqlite, { name: "broken", signal: cancel.signal })).rejects.toMatchObject({
		errors: [reason, pause],
	});
	expect(held()).toBe(true);
});

it("does not release ownership if both closing SQLite and pausing file access fail", async () => {
	const { sqlite, held, pool } = await worker();
	const db = await openOpfsSqlite(sqlite, { name: "data" });
	const close = new Error("close failed"),
		pause = new Error("pause failed");
	const original = pool.OpfsSAHPoolDb.prototype.close;
	vi.spyOn(pool.OpfsSAHPoolDb.prototype, "close").mockImplementationOnce(function (
		this: InstanceType<typeof pool.OpfsSAHPoolDb>,
	) {
		original.call(this);
		throw close;
	});
	pool.pauseVfs.mockImplementationOnce(() => {
		throw pause;
	});
	await expect(db.close()).rejects.toMatchObject({ errors: [close, pause] });
	expect(held()).toBe(true);
});

it("reports a transaction failure and an interrupted rollback together", async () => {
	const { sqlite, pool } = await worker();
	const db = await openOpfsSqlite(sqlite, { name: "broken" });
	const rollback = new Error("rollback failed"),
		failure = new Error("write failed");
	try {
		await expect(
			db.transaction(async () => {
				vi.spyOn(pool.OpfsSAHPoolDb.prototype, "exec").mockImplementationOnce(() => {
					throw rollback;
				});
				throw failure;
			}),
		).rejects.toMatchObject({ errors: [failure, rollback] });
	} finally {
		await db.close();
	}
});
