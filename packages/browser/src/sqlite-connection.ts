import {
	OperationQueue,
	withSqliteBindings,
	type SqliteDatabase,
	type SqliteExecutor,
	type SqliteValue,
} from "@tome/kit/sqlite";
import type { Database, Sqlite3Static } from "@sqlite.org/sqlite-wasm";

export class BrowserDatabaseBusyError extends Error {
	constructor(name: string) {
		super(`Another worker owns browser database ${name}`);
		this.name = "BrowserDatabaseBusyError";
	}
}

export type BrowserSqliteOptions = {
	/** A stable origin-local application name. */
	readonly name: string;
	/** Reject immediately by default, or wait until the previous owner closes. */
	readonly lock?: "reject" | "wait";
	/** Cancels waiting for ownership. Once open, close the returned database. */
	readonly signal?: AbortSignal;
};

class BrowserSqliteExecutor implements SqliteExecutor {
	readonly handle: Database;
	readonly check: () => void;
	constructor(handle: Database, check: () => void) {
		this.handle = handle;
		this.check = check;
	}

	async exec(sql: string): Promise<void> {
		this.check();
		this.handle.exec(sql);
	}
	async run(sql: string, ...params: SqliteValue[]): Promise<void> {
		this.check();
		this.handle.exec({ sql, bind: params });
	}
	async runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
		this.check();
		this.handle.exec({ sql, bind: params });
		return Number(this.handle.changes());
	}
	async get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
		this.check();
		return this.handle.selectObject(sql, params.length ? params : undefined) as T | undefined;
	}
	async all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		this.check();
		return this.handle.selectObjects(sql, params.length ? params : undefined) as T[];
	}
}

export async function acquireDatabase(storage: "opfs" | "indexeddb", options: BrowserSqliteOptions) {
	const { name, lock, signal } = options;
	const worker = globalThis;
	if (typeof name !== "string" || !/^[a-zA-Z0-9._-]{1,100}$/.test(name))
		throw new Error("Invalid browser database name");
	if (
		typeof document !== "undefined" ||
		typeof navigator === "undefined" ||
		!navigator.locks ||
		(storage === "opfs"
			? !("FileSystemSyncAccessHandle" in worker) || typeof worker.FileSystemSyncAccessHandle !== "function"
			: typeof indexedDB === "undefined")
	) {
		if (storage === "indexeddb")
			throw new Error("IndexedDB SQLite requires a dedicated worker with Web Locks and IndexedDB");
		throw new Error("OPFS SQLite requires a dedicated worker with Web Locks and OPFS sync access handles");
	}
	signal?.throwIfAborted();
	const acquired = Promise.withResolvers<void>();
	const released = Promise.withResolvers<void>();
	const lockName = `tome:${storage}:${name}`;
	const ownership = navigator.locks.request(
		lockName,
		lock === "wait" ? { mode: "exclusive", ...(signal ? { signal } : {}) } : { mode: "exclusive", ifAvailable: true },
		async (granted) => {
			if (!granted) throw new BrowserDatabaseBusyError(name);
			acquired.resolve();
			await released.promise;
		},
	);
	void ownership.catch(acquired.reject);
	await acquired.promise;

	return {
		name,
		signal,
		release() {
			released.resolve();
			return ownership;
		},
	};
}

export function queuedDatabase(
	sqlite: Sqlite3Static,
	handle: Database,
	pause: () => void,
	release: () => Promise<void>,
	persistence?: {
		readonly failure: Error | undefined;
		save(kind: "read" | "write" | "transaction"): Promise<void>;
	},
): SqliteDatabase {
	const queue = new OperationQueue();
	let closed = false;
	let closePromise: Promise<void> | undefined;
	const check = () => {
		if (closed) throw new Error("SQLite database is closed");
		if (persistence?.failure) throw persistence.failure;
	};
	const inTransaction = (): boolean => {
		const pointer = handle.pointer;
		if (!pointer) return false;
		return sqlite.capi.sqlite3_get_autocommit(pointer) === 0;
	};
	const commands = new BrowserSqliteExecutor(handle, check);
	function schedule<T>(operation: () => Promise<T>, kind: "read" | "write" | "transaction" = "write") {
		const task = persistence
			? async () => {
					check();
					let outcome: { value: T } | { error: unknown };
					try {
						outcome = { value: await operation() };
					} catch (error) {
						outcome = { error };
					}
					// An exec batch can commit its first statement before a later statement fails.
					if (!closed && !persistence.failure)
						try {
							if (inTransaction()) throw new Error("Use transaction() for multi-statement browser changes");
							await persistence.save(kind);
						} catch (error) {
							closed = true;
							if ("error" in outcome)
								throw new AggregateError([outcome.error, error], "SQLite operation and persistence failed");
							throw error;
						}
					if ("error" in outcome) throw outcome.error;
					check();
					return outcome.value;
				}
			: operation;
		return kind === "transaction" ? queue.hold(task) : queue.run(task);
	}
	return {
		persistent: true,
		exec: (sql) => schedule(() => commands.exec(sql)),
		run: (sql, ...params) => withSqliteBindings(params, (args) => schedule(() => commands.run(sql, ...args))),
		runCounted: (sql, ...params) =>
			withSqliteBindings(params, (args) => schedule(() => commands.runCounted(sql, ...args))),
		get: (sql, ...params) => withSqliteBindings(params, (args) => schedule(() => commands.get(sql, ...args), "read")),
		all: (sql, ...params) => withSqliteBindings(params, (args) => schedule(() => commands.all(sql, ...args), "read")),
		transaction: (callback) =>
			schedule(async () => {
				check();
				let active = true;
				const checkTransaction = () => {
					check();
					if (!active) throw new Error("SQLite transaction handle is no longer active");
					if (!inTransaction()) throw new Error("SQLite transaction was ended inside the callback");
				};
				handle.exec(persistence ? "BEGIN" : "BEGIN IMMEDIATE");
				try {
					const value = await callback(new BrowserSqliteExecutor(handle, checkTransaction));
					checkTransaction();
					active = false;
					handle.exec("COMMIT");
					return value;
				} catch (error) {
					active = false;
					if (inTransaction()) {
						try {
							handle.exec("ROLLBACK");
						} catch (rollback) {
							closed = true;
							throw new AggregateError([error, rollback], "SQLite transaction and rollback failed");
						}
					}
					throw error;
				}
			}, "transaction"),
		close: () =>
			(closePromise ??= queue.hold(async () => {
				closed = true;
				const errors: unknown[] = [];
				try {
					handle.close();
				} catch (error) {
					errors.push(error);
				}
				try {
					// Never transfer ownership while this worker may still hold file handles.
					pause();
					await release();
				} catch (error) {
					errors.push(error);
				}
				if (errors.length === 1) throw errors[0];
				if (errors.length > 1) throw new AggregateError(errors, "SQLite close and VFS pause failed");
			})),
	};
}
