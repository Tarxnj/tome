import { checkQueuedBindings } from "../../../test/sqlite-bindings.ts";
import { createModels } from "@tome/ai";
import { worker } from "./sqlite-worker.ts";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserDatabaseBusyError, openBrowserRuntime, openIndexedDbSqlite, openOpfsSqlite } from "../src/index.ts";

afterEach(() => vi.unstubAllGlobals());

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
			db.transaction(async (tx) => {
				await tx.exec("CREATE TABLE pending(x)");
				vi.spyOn(pool.OpfsSAHPoolDb.prototype, "exec").mockImplementationOnce(() => {
					throw rollback;
				});
				throw failure;
			}),
		).rejects.toMatchObject({ errors: [failure, rollback] });
		await expect(db.all("SELECT * FROM pending")).rejects.toThrow(/closed|rollback/);
		await expect(db.run("COMMIT")).rejects.toThrow(/closed|rollback/);
	} finally {
		await db.close();
	}
});

it("cancels during VFS installation before opening SQLite and releases the Web Lock", async () => {
	const { sqlite, held, pool, install } = await worker();
	const controller = new AbortController();
	const reason = new Error("cancelled during vfs init");
	const opened = vi.fn();
	pool.OpfsSAHPoolDb = class extends pool.OpfsSAHPoolDb {
		constructor() {
			super();
			opened();
		}
	};
	install.mockImplementationOnce(async () => {
		controller.abort(reason);
		return pool;
	});
	await expect(openOpfsSqlite(sqlite, { name: "abort-race", signal: controller.signal })).rejects.toBe(reason);
	expect(opened).not.toHaveBeenCalled();
	expect(pool.pauseVfs).toHaveBeenCalledOnce();
	expect(held()).toBe(false);
});

it("keeps the requested database name and cancellation signal while acquiring the Web Lock", async () => {
	const { sqlite, install, held } = await worker();
	const cancel = new AbortController();
	const settings = { name: "first", signal: cancel.signal };
	const opening = openOpfsSqlite(sqlite, settings);
	settings.name = "second";
	const db = await opening;
	try {
		expect.soft(install).toHaveBeenCalledWith(expect.objectContaining({ name: "tome-first" }));
	} finally {
		await db.close();
	}
	const pending = openOpfsSqlite(sqlite, settings);
	settings.signal = new AbortController().signal;
	cancel.abort(new Error("cancel requested open"));
	await expect(pending.then((other) => other.close())).rejects.toThrow("cancel requested open");
	expect(held()).toBe(false);
});

it("cannot commit a later write when SQLite already rolled the transaction back", async () => {
	const { sqlite } = await worker();
	const db = await openOpfsSqlite(sqlite, { name: "rollback" });
	try {
		await db.exec("CREATE TABLE notes (title TEXT PRIMARY KEY)");
		await expect(
			db.transaction(async (tx) => {
				await tx.run("INSERT INTO notes VALUES ('draft')");
				await expect(tx.run("INSERT OR ROLLBACK INTO notes VALUES ('draft')")).rejects.toThrow();
				await tx.run("INSERT INTO notes VALUES ('leaked')");
			}),
		).rejects.toThrow();
		expect(await db.all("SELECT * FROM notes")).toEqual([]);
		await db.transaction((tx) => tx.run("INSERT INTO notes VALUES ('saved')"));
		expect(await db.all("SELECT * FROM notes")).toEqual([{ title: "saved" }]);
	} finally {
		await db.close();
	}
});

it("rejects unavailable storage without silently selecting another backend", async () => {
	const { sqlite, held, install } = await worker();
	vi.stubGlobal("indexedDB", undefined);
	await expect(openIndexedDbSqlite(sqlite, { name: "data" })).rejects.toThrow(/IndexedDB/);
	await expect(
		Reflect.apply(openBrowserRuntime, undefined, [{ name: "data", storage: "unknown", sqlite }]),
	).rejects.toThrow(/Unknown browser storage/);
	expect(held()).toBe(false);
	expect(install).not.toHaveBeenCalled();
});
it.each(["blocked", "aborted"])(
	"releases the Web Lock and closes a late IndexedDB connection after a %s open",
	async (mode) => {
		const { sqlite, held, install } = await worker();
		vi.stubGlobal("FileSystemSyncAccessHandle", undefined);
		const close = vi.fn();
		const opening = Promise.withResolvers<void>();
		const request = { result: { close }, onblocked: () => {}, onsuccess: () => {} };
		vi.stubGlobal("indexedDB", {
			open() {
				opening.resolve();
				return request;
			},
		});
		const abort = new AbortController();
		const db = openIndexedDbSqlite(sqlite, { name: "blocked", signal: abort.signal });
		await opening.promise;
		expect(held()).toBe(true);
		if (mode === "blocked") request.onblocked();
		else abort.abort(Error("aborted"));
		await expect(db).rejects.toThrow(/blocked|aborted/i);
		expect(held()).toBe(false);
		request.onsuccess();
		expect(close).toHaveBeenCalledTimes(1);
		expect(install).not.toHaveBeenCalled();
	},
	3000,
);

it("uses the same database name for the Web Lock and the OPFS pool", async () => {
	const { sqlite, install } = await worker();
	const lock = vi.spyOn(navigator.locks, "request");
	let name = "selected";
	const db = await openOpfsSqlite(sqlite, {
		get name() {
			const current = name;
			name = "other";
			return current;
		},
	});
	try {
		expect(lock.mock.calls[0]?.[0]).toBe("tome:opfs:selected");
		expect(install).toHaveBeenCalledWith(expect.objectContaining({ name: "tome-selected" }));
	} finally {
		await db.close();
	}
});

it("preserves unstructured initialization failures and releases the Web Lock", async () => {
	const { install, sqlite, held } = await worker();
	for (const reason of ["offline", Object.create(null)]) {
		install.mockRejectedValueOnce(reason);
		await expect(openOpfsSqlite(sqlite, { name: "reopen", lock: "wait" })).rejects.toBe(reason);
		expect(held()).toBe(false);
	}
});

it("closes the raw database when observation cannot initialize and permits a later reopen", async () => {
	const { sqlite, pool, held } = await worker();
	const cause = new Error("quota exhausted");
	using _exec = vi.spyOn(pool.OpfsSAHPoolDb.prototype, "exec").mockImplementationOnce(() => {
		throw cause;
	});
	const options = { name: "interrupted", sqlite, runtime: { models: createModels() } };
	await expect(openBrowserRuntime(options)).rejects.toBe(cause);
	expect(held()).toBe(false);
	const next = await openBrowserRuntime(options);
	await next.close();
	expect(held()).toBe(false);
});

it("reports a close failure even when pausing succeeds and the next owner can acquire the lock", async () => {
	const { sqlite, pool, held } = await worker();
	const db = await openOpfsSqlite(sqlite, { name: "closing" });
	const original = pool.OpfsSAHPoolDb.prototype.close;
	const failure = new Error("close failed");
	using _close = vi.spyOn(pool.OpfsSAHPoolDb.prototype, "close").mockImplementationOnce(function (
		this: InstanceType<typeof pool.OpfsSAHPoolDb>,
	) {
		original.call(this);
		throw failure;
	});
	await expect(db.close()).rejects.toBe(failure);
	expect(held()).toBe(false);
});

it("retains ownership if the VFS rejects with an empty reason", async () => {
	const { sqlite, pool, held } = await worker();
	const db = await openOpfsSqlite(sqlite, { name: "locked" });
	pool.pauseVfs.mockImplementationOnce(() => {
		throw undefined;
	});
	await expect(db.close()).rejects.toBeUndefined();
	expect(held()).toBe(true);
});

it("invalidates the transaction if SQLite disposes the handle mid-call", async () => {
	const { sqlite, pool } = await worker();
	let dispose: (() => void) | undefined;
	pool.OpfsSAHPoolDb = class extends pool.OpfsSAHPoolDb {
		constructor() {
			super();
			dispose = () => this.close();
		}
	};
	const db = await openOpfsSqlite(sqlite, { name: "disconnected" });
	try {
		await expect(
			db.transaction(async () => {
				dispose?.();
			}),
		).rejects.toThrow("ended inside");
	} finally {
		await db.close();
	}
});

it("captures queued byte bindings before the caller reuses a view", async () => {
	const { sqlite } = await worker();
	await checkQueuedBindings(await openOpfsSqlite(sqlite, { name: "queued" }));
});
