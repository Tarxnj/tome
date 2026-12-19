import { OperationQueue, type SqliteDatabase, type SqliteExecutor, type SqliteValue } from "@tome/core/sqlite";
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

function isTransientHandleContention(error: unknown): boolean {
	if (error === null || typeof error !== "object") return false;
	const name = "name" in error && typeof error.name === "string" ? error.name : "";
	const message = "message" in error && typeof error.message === "string" ? error.message : String(error);
	return (
		name === "NoModificationAllowedError" ||
		message.includes("NoModificationAllowedError") ||
		message.includes("createSyncAccessHandle")
	);
}

async function waitRetry(ms: number, signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	await new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? new Error("Aborted"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** Open in a dedicated worker. The Web Lock is held until close or worker death. */
export async function openOpfsSqlite(sqlite: Sqlite3Static, options: BrowserSqliteOptions): Promise<SqliteDatabase> {
	if (!/^[a-zA-Z0-9._-]{1,100}$/.test(options.name)) throw new Error("Invalid browser database name");
	if (
		typeof document !== "undefined" ||
		typeof navigator === "undefined" ||
		!navigator.locks ||
		typeof (globalThis as { readonly FileSystemSyncAccessHandle?: unknown }).FileSystemSyncAccessHandle ===
			"undefined"
	) {
		throw new Error("OPFS SQLite requires a dedicated worker with Web Locks and OPFS sync access handles");
	}
	options.signal?.throwIfAborted();
	const acquired = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const lockName = `tome:opfs:${options.name}`;
	const ownership = navigator.locks.request(
		lockName,
		options.lock === "wait"
			? { mode: "exclusive", ...(options.signal ? { signal: options.signal } : {}) }
			: { mode: "exclusive", ifAvailable: true },
		async (lock) => {
			if (!lock) throw new BrowserDatabaseBusyError(options.name);
			acquired.resolve();
			await release.promise;
		},
	);
	void ownership.catch(acquired.reject);
	await acquired.promise;
	let releaseAllowed = true;
	try {
		options.signal?.throwIfAborted();
		const installOptions = {
			name: `tome-${options.name}`,
			preserveOnInitFailure: true,
			forceReinitIfPreviouslyFailed: true,
		};
		let pool: Awaited<ReturnType<Sqlite3Static["installOpfsSAHPoolVfs"]>>;
		for (let attempt = 0; ; attempt++) {
			try {
				pool = await sqlite.installOpfsSAHPoolVfs(installOptions);
				await pool.unpauseVfs();
				break;
			} catch (error) {
				if (!isTransientHandleContention(error) || attempt >= 6) throw error;
				await waitRetry(25 * 2 ** attempt, options.signal);
			}
		}
		let handle: Database;
		try {
			options.signal?.throwIfAborted();
			handle = new pool.OpfsSAHPoolDb("/application.sqlite3");
		} catch (error) {
			try {
				pool.pauseVfs();
			} catch (pause) {
				releaseAllowed = false;
				throw new AggregateError([error, pause], "SQLite open and VFS pause failed");
			}
			throw error;
		}
		const queue = new OperationQueue();
		let closed = false;
		let closePromise: Promise<void> | undefined;
		const check = () => {
			if (closed) throw new Error("SQLite database is closed");
		};
		const inTransaction = (): boolean => {
			const pointer = handle.pointer;
			if (!pointer) return false;
			return sqlite.capi.sqlite3_get_autocommit(pointer) === 0;
		};
		const commands = new BrowserSqliteExecutor(handle, check);
		return {
			persistent: true,
			exec: (sql) => queue.run(() => commands.exec(sql)),
			run: (sql, ...params) => queue.run(() => commands.run(sql, ...params)),
			runCounted: (sql, ...params) => queue.run(() => commands.runCounted(sql, ...params)),
			get: (sql, ...params) => queue.run(() => commands.get(sql, ...params)),
			all: (sql, ...params) => queue.run(() => commands.all(sql, ...params)),
			transaction: (callback) =>
				queue.hold(async () => {
					check();
					let active = true;
					const tx = new BrowserSqliteExecutor(handle, () => {
						check();
						if (!active) throw new Error("SQLite transaction handle is no longer active");
					});
					handle.exec("BEGIN IMMEDIATE");
					try {
						const value = await callback(tx);
						active = false;
						if (!inTransaction()) throw new Error("SQLite transaction was ended inside the callback");
						handle.exec("COMMIT");
						return value;
					} catch (error) {
						active = false;
						if (inTransaction()) {
							try {
								handle.exec("ROLLBACK");
							} catch (rollback) {
								throw new AggregateError([error, rollback], "SQLite transaction and rollback failed");
							}
						}
						throw error;
					}
				}),
			close: () =>
				(closePromise ??= queue.hold(async () => {
					closed = true;
					let closeError: unknown;
					try {
						handle.close();
					} catch (error) {
						closeError = error;
					}
					let pauseError: unknown;
					try {
						pool.pauseVfs();
					} catch (error) {
						pauseError = error;
					}
					if (pauseError === undefined) {
						release.resolve();
						await ownership;
					}
					if (closeError !== undefined && pauseError !== undefined) {
						throw new AggregateError([closeError, pauseError], "SQLite close and VFS pause failed");
					}
					if (closeError !== undefined) throw closeError;
					if (pauseError !== undefined) throw pauseError;
				})),
		};
	} catch (error) {
		if (releaseAllowed) {
			release.resolve();
			await ownership;
		}
		throw error;
	}
}
