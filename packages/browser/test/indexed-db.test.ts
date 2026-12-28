import { createModels } from "@tome/ai";
import { openBrowserRuntime } from "../src/index.ts";
import { IDBFactory, IDBObjectStore, IDBKeyRange } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
import { openIndexedDbSqlite } from "../src/sqlite.ts";
import { worker } from "./sqlite-worker.ts";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function setup() {
	const { sqlite, held, install } = await worker();
	vi.stubGlobal("FileSystemSyncAccessHandle", undefined);
	vi.stubGlobal("indexedDB", new IDBFactory());
	vi.stubGlobal("IDBKeyRange", IDBKeyRange);
	const open = () => openIndexedDbSqlite(sqlite, { name: "notes" });
	return { open, held, install, sqlite };
}

function request<T>(value: IDBRequest<T>) {
	return new Promise<T>((resolve, reject) => {
		value.onsuccess = () => resolve(value.result);
		value.onerror = () => reject(value.error);
	});
}

it("restores committed rows, including RETURNING, without using OPFS or keeping truncated pages", async () => {
	const { open, install, held } = await setup();
	const db = await open();
	try {
		await db.exec("CREATE TABLE docs(id INTEGER PRIMARY KEY, body BLOB)");
		await db.transaction(async (tx) => {
			await tx.run("INSERT INTO docs VALUES(1,zeroblob(180000))");
			await tx.run("INSERT INTO docs VALUES(2,'before')");
		});
		await expect(
			db.transaction(async (tx) => {
				await tx.run("DELETE FROM docs");
				throw new Error("cancelled");
			}),
		).rejects.toThrow("cancelled");
		expect(await db.get("UPDATE docs SET body='changed' WHERE id=2 RETURNING id")).toEqual({ id: 2 });
	} finally {
		await db.close();
	}
	expect(held()).toBe(false);
	const second = await open();
	try {
		expect(await second.all("SELECT id, length(body) AS size FROM docs ORDER BY id")).toEqual([
			{ id: 1, size: 180000 },
			{ id: 2, size: 7 },
		]);
		await second.exec("DELETE FROM docs WHERE id=1; VACUUM");
		await expect(second.exec("INSERT INTO docs VALUES(3,42); DELETE FROM absent")).rejects.toThrow("absent");
	} finally {
		await second.close();
	}
	const third = await open();
	try {
		expect(await third.all("SELECT * FROM docs ORDER BY id")).toEqual([
			{ id: 2, body: "changed" },
			{ id: 3, body: 42 },
		]);
	} finally {
		await third.close();
	}
	expect(install).not.toHaveBeenCalled();
});

it("rejects a failed persistence step, then reopens the last complete revision", async () => {
	const { open } = await setup();
	const db = await open();
	try {
		await db.exec("CREATE TABLE data(v); INSERT INTO data VALUES('safe')");
		vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (this: IDBObjectStore) {
			this.transaction.abort();
			throw new Error("quota");
		});
		await expect(
			db.exec("INSERT INTO data VALUES(zeroblob(80000)); INSERT INTO absent VALUES(1)"),
		).rejects.toMatchObject({
			errors: [
				expect.objectContaining({ message: expect.stringContaining("absent") }),
				expect.objectContaining({ message: "quota" }),
			],
		});
		await expect(db.get("SELECT * FROM data")).rejects.toThrow("closed");
	} finally {
		await db.close();
	}
	const second = await open();
	try {
		expect(await second.all("SELECT * FROM data")).toEqual([{ v: "safe" }]);
		await expect(second.exec("BEGIN")).rejects.toThrow("transaction()");
	} finally {
		await second.close();
	}
});

it("stops reading a stale in-memory copy when another client requests database deletion", async () => {
	const { open, held } = await setup();
	const db = await open();
	try {
		await db.exec("CREATE TABLE data(v)");
		await request(indexedDB.deleteDatabase("tome:sqlite:notes"));
		await expect(db.get("SELECT * FROM data")).rejects.toThrow("connection closed");
	} finally {
		await db.close();
	}
	expect(held()).toBe(false);
});

it.each([
	{ size: -1, offset: 0, error: "Invalid IndexedDB database size" },
	{ size: 512, offset: 5, error: "Incomplete IndexedDB database" },
	{ size: 512, offset: 0, error: /not a database|Invalid IndexedDB SQLite/ },
])("rejects invalid data without reinitializing it ($size bytes at $offset)", async ({ size, offset, error }) => {
	const { open, held } = await setup();
	const start = indexedDB.open("tome:sqlite:notes", 1);
	start.onupgradeneeded = () => {
		const store = start.result.createObjectStore("main");
		store.put(size, -1);
		store.put(new Uint8Array(512).fill(99), offset);
	};
	(await request(start)).close();
	await expect(open()).rejects.toThrow(error);
	expect(held()).toBe(false);
	const stored = await request(indexedDB.open("tome:sqlite:notes", 1));
	try {
		expect(await request(stored.transaction("main").objectStore("main").get(offset))).toEqual(
			new Uint8Array(512).fill(99),
		);
	} finally {
		stored.close();
	}
});

it("refuses a complete set of blocks with an inconsistent SQLite header", async () => {
	const { open, held } = await setup();
	const db = await open();
	try {
		await db.exec("CREATE TABLE data(v); INSERT INTO data VALUES('ok')");
	} finally {
		await db.close();
	}
	const storage = await request(indexedDB.open("tome:sqlite:notes", 1));
	try {
		const bytes: unknown = await request(storage.transaction("main").objectStore("main").get(0));
		if (!(bytes instanceof Uint8Array)) throw Error("Missing first block");
		// Claim one page in the freelist without a corresponding entry.
		new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(36, 1);
		await request(storage.transaction("main", "readwrite").objectStore("main").put(bytes, 0));
	} finally {
		storage.close();
	}
	await expect(open()).rejects.toThrow("Invalid IndexedDB SQLite database");
	expect(held()).toBe(false);
});

it("keeps stale rows out of transaction callbacks after a storage disconnect", async () => {
	const { open, held } = await setup();
	const db = await open();
	try {
		await db.exec("CREATE TABLE data(v); INSERT INTO data VALUES('before')");
		const observed: unknown[] = [];
		const first = db.transaction(async (tx) => {
			observed.push(await tx.get("SELECT * FROM data"));
			await request(indexedDB.deleteDatabase("tome:sqlite:notes"));
			observed.push(await tx.get("SELECT * FROM data"));
		});
		const queued = db.transaction(async () => {
			observed.push("queued callback");
		});
		await expect(first).rejects.toThrow(/closed/);
		await expect(queued).rejects.toThrow(/closed/);
		expect(observed).toEqual([{ v: "before" }]);
	} finally {
		await db.close();
	}
	expect(held()).toBe(false);
});

it("can read a transaction without room for a new database image but refuses unpersisted writes", async () => {
	const { open, sqlite } = await setup();
	const db = await open();
	try {
		await db.transaction((tx) => tx.exec("CREATE TABLE data(v); INSERT INTO data VALUES(1)"));
		using _failure = vi.spyOn(sqlite.capi, "sqlite3_js_db_export").mockImplementation(() => {
			throw new Error("No space for a snapshot");
		});
		expect(await db.transaction((tx) => tx.get("SELECT * FROM data"))).toEqual({ v: 1 });
		await expect(db.transaction((tx) => tx.get("UPDATE data SET v=2 RETURNING v"))).rejects.toThrow("No space");
	} finally {
		await db.close();
	}
	const restored = await open();
	try {
		expect(await restored.get("SELECT * FROM data")).toEqual({ v: 1 });
	} finally {
		await restored.close();
	}
});

it("opens the selected IndexedDB driver once even if the caller changes it during initialization", async () => {
	const { sqlite, install, held } = await setup();
	let reads = 0;
	const host = await openBrowserRuntime({
		name: "app",
		sqlite,
		runtime: { models: createModels() },
		get storage() {
			return ++reads === 1 ? ("indexeddb" as const) : ("opfs" as const);
		},
	});
	try {
		expect(await host.engine.getRun("unknown")).toBeUndefined();
	} finally {
		await host.close();
	}
	expect(reads).toBe(1);
	expect(held()).toBe(false);
	expect(install).not.toHaveBeenCalled();
});

it("does not persist an unchanged database image again", async () => {
	const { open } = await setup();
	const db = await open();
	try {
		await db.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY)");
		const write = vi.spyOn(IDBObjectStore.prototype, "put");
		await db.exec("SELECT id FROM notes");
		expect(write).not.toHaveBeenCalled();
	} finally {
		await db.close();
	}
});
it("drops the Web Lock after the backing store closes while opening the snapshot", async () => {
	const { open, held } = await setup();
	const all = IDBObjectStore.prototype.getAllKeys;
	vi.spyOn(IDBObjectStore.prototype, "getAllKeys").mockImplementationOnce(function (this: IDBObjectStore) {
		const db = this.transaction.db;
		const result = all.call(this);
		this.transaction.addEventListener("complete", () => db.onclose?.(new Event("close")));
		return result;
	});
	await expect(open()).rejects.toThrow("connection closed");
	expect(held()).toBe(false);
});

it("leaves a newer IndexedDB schema intact and releases ownership on version mismatch", async () => {
	const { open, held } = await setup();
	const upgraded = await request(indexedDB.open("tome:sqlite:notes", 2));
	upgraded.close();
	await expect(open()).rejects.toMatchObject({ name: "VersionError" });
	expect(held()).toBe(false);
	const current = await request(indexedDB.open("tome:sqlite:notes"));
	try {
		expect(current.version).toBe(2);
	} finally {
		current.close();
	}
});
