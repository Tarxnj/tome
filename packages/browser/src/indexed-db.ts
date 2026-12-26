import type { Database, Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import { acquireDatabase, queuedDatabase, type BrowserSqliteOptions } from "./sqlite-connection.ts";

const chunkSize = 64 * 1024;
const storeName = "main";
function openStorage(name: string, signal?: AbortSignal): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(`tome:sqlite:${name}`, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(storeName);
		// IndexedDB can't cancel an open request. Close a late handle instead of leaving it alive.
		let abandoned = false;
		function abort() {
			fail(signal?.reason);
		}
		function fail(reason: unknown) {
			abandoned = true;
			signal?.removeEventListener("abort", abort);
			reject(reason);
		}
		signal?.addEventListener("abort", abort, { once: true });
		request.onerror = () => fail(request.error);
		request.onblocked = () => fail(new Error("IndexedDB open blocked. Close other tabs and try again."));
		request.onsuccess = () => {
			signal?.removeEventListener("abort", abort);
			if (abandoned) request.result.close();
			else resolve(request.result);
		};
	});
}

function settled(tx: IDBTransaction) {
	return new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
	});
}
async function read(storage: IDBDatabase) {
	const tx = storage.transaction(storeName, "readonly");
	const store = tx.objectStore(storeName);
	const keys = store.getAllKeys();
	const all = store.getAll();
	await settled(tx);
	const [size, ...chunks]: unknown[] = all.result;
	if (!all.result.length) return new Uint8Array();
	if (
		keys.result[0] !== -1 ||
		typeof size !== "number" ||
		!Number.isSafeInteger(size) ||
		size < 1 ||
		chunks.length !== Math.ceil(size / chunkSize)
	)
		throw new Error("Invalid IndexedDB database size");
	const output = new Uint8Array(size);
	for (const [i, chunk] of chunks.entries()) {
		if (
			keys.result[i + 1] !== i * chunkSize ||
			!(chunk instanceof Uint8Array) ||
			chunk.length !== Math.min(chunkSize, size - i * chunkSize)
		)
			throw new Error("Incomplete IndexedDB database");
		output.set(chunk, i * chunkSize);
	}
	return output;
}
function differs(next: Uint8Array, previous: Uint8Array, from: number) {
	const until = Math.min(from + chunkSize, next.length);
	if (until !== Math.min(from + chunkSize, previous.length)) return true;
	for (let i = from; i < until; i++) if (next[i] !== previous[i]) return true;
	return false;
}
async function save(storage: IDBDatabase, next: Uint8Array, previous: Uint8Array) {
	const changed: number[] = [];
	for (let start = 0; start < next.length; start += chunkSize) if (differs(next, previous, start)) changed.push(start);
	if (!changed.length && next.length === previous.length) return;
	const tx = storage.transaction(storeName, "readwrite", { durability: "strict" });
	const done = settled(tx);
	const store = tx.objectStore(storeName);
	try {
		if (previous.length !== next.length) {
			store.put(next.length, -1);
			if (previous.length > next.length) store.delete(IDBKeyRange.lowerBound(next.length));
		}
		for (const offset of changed) store.put(next.slice(offset, offset + chunkSize), offset);
	} catch (error) {
		try {
			tx.abort();
		} catch {
			/* An aborted request may have ended the transaction already. */
		}
		await done.catch(() => undefined);
		throw error;
	}
	await done;
}
function restore(sqlite: Sqlite3Static, db: Database, bytes: Uint8Array) {
	if (!bytes.length) return;
	const { capi, wasm } = sqlite;
	const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
	const pointer = wasm.allocFromTypedArray(bytes);
	const code = capi.sqlite3_deserialize(db, "main", pointer, bytes.length, bytes.length, flags);
	if (code !== capi.SQLITE_OK || db.selectValue("PRAGMA quick_check") !== "ok")
		throw new Error("Invalid IndexedDB SQLite database");
}

/** Use SQLite in memory with atomic IndexedDB commits. Intended for small worker-owned databases. */
export async function openIndexedDbSqlite(
	sqlite: Sqlite3Static,
	options: BrowserSqliteOptions,
): Promise<SqliteDatabase> {
	const { name, signal, release } = await acquireDatabase("indexeddb", options);
	let storage: IDBDatabase | undefined, handle: Database | undefined;
	try {
		signal?.throwIfAborted();
		const durable = await openStorage(name, signal);
		storage = durable;
		let failure: Error | undefined;
		durable.onversionchange = durable.onclose = () => {
			failure = new Error("IndexedDB connection closed. Reopen the database.");
			durable.close();
		};
		let previous = await read(durable);
		if (failure) throw failure;
		signal?.throwIfAborted();
		const db = new sqlite.oo1.DB(":memory:");
		handle = db;
		restore(sqlite, db, previous);
		// A statement which returns rows can also write through RETURNING.
		let committed = false;
		sqlite.capi.sqlite3_commit_hook(
			db,
			() => {
				committed = true;
				return 0;
			},
			0,
		);
		return queuedDatabase(sqlite, db, () => durable.close(), release, {
			get failure() {
				return failure;
			},
			async save(kind) {
				if (kind !== "write" && !committed) return;
				committed = false;
				const next = sqlite.capi.sqlite3_js_db_export(db);
				await save(durable, next, previous);
				previous = next;
			},
		});
	} catch (error) {
		try {
			handle?.close();
		} finally {
			storage?.close();
			await release();
		}
		throw error;
	}
}
