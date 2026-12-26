import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { constants, existsSync, realpathSync } from "node:fs";
import { copyFile, link, mkdir, open, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, resolve, sep } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "./database.ts";
import { readOnly } from "./read-only.ts";
import { OperationQueue } from "./operation-queue.ts";

type PathWriteLock = {
	readonly queue: OperationQueue;
	refs: number;
};

const pathWriteLocks = new Map<string, PathWriteLock>();
const MAX_SYNC_BUSY_SLICE_MS = 25;

function acquirePathWriteLock(key: string): PathWriteLock {
	let entry = pathWriteLocks.get(key);
	if (!entry) {
		entry = { queue: new OperationQueue(), refs: 0 };
		pathWriteLocks.set(key, entry);
	}
	entry.refs++;
	return entry;
}

function releasePathWriteLock(key: string): void {
	const entry = pathWriteLocks.get(key);
	if (!entry) return;
	entry.refs--;
	if (entry.refs <= 0) pathWriteLocks.delete(key);
}

function sqliteDirectory(path: string): string | undefined {
	if (!path || path === ":memory:" || path.startsWith("file::memory:")) return undefined;
	if (!path.startsWith("file:")) return dirname(path);
	const url = new URL(path, pathToFileURL(process.cwd() + sep));
	if (url.searchParams.get("mode") === "memory") return undefined;
	url.pathname = url.pathname.replace(/%2f/gi, "/");
	return dirname(fileURLToPath(url));
}

function isSqliteBusyError(error: unknown): boolean {
	if (error === null || typeof error !== "object") return false;
	const errcode = "errcode" in error ? error.errcode : undefined;
	return errcode === 5 || errcode === 6;
}

async function runWithAsyncBusyRetry<T>(budgetMs: number, operation: () => T): Promise<T> {
	if (budgetMs <= 0) return operation();
	const deadline = Date.now() + budgetMs;
	let backoffMs = 5;
	for (;;) {
		try {
			return operation();
		} catch (error) {
			const remaining = deadline - Date.now();
			if (!isSqliteBusyError(error) || remaining <= 0) throw error;
			const waitMs = Math.min(backoffMs, remaining);
			await new Promise((r) => setTimeout(r, waitMs));
			backoffMs = Math.min(50, backoffMs * 2);
		}
	}
}

export type NodeSqliteMode = "read-write" | "read-only";
export type SqliteGroupCommitOptions = {
	readonly maxBatchSize?: number;
	readonly maxDelayMs?: number;
};
export type NodeSqliteDatabaseOptions = {
	readonly mode?: NodeSqliteMode;
	readonly readOnly?: boolean;
	readonly walAutoCheckpointPages?: number;
	readonly busyTimeoutMs?: number;
	readonly synchronous?: "NORMAL" | "FULL";
	/** Batch concurrent write transactions into a single SQLite COMMIT using SAVEPOINT isolation. */
	readonly groupCommit?: boolean | SqliteGroupCommitOptions;
};
type GroupCommitEntry = {
	readonly prepare: () => Promise<() => void>;
	readonly reject: (reason: unknown) => void;
};
type TransactionScope = { active: boolean };

abstract class Statements implements SqliteExecutor {
	protected readonly database: DatabaseSync;
	protected readonly statements: Map<string, StatementSync>;

	constructor(database: DatabaseSync, statements: Map<string, StatementSync>) {
		this.database = database;
		this.statements = statements;
	}

	#prepared(sql: string): StatementSync {
		const cached = this.statements.get(sql);
		if (cached !== undefined) {
			if (this.statements.size > 128) {
				this.statements.delete(sql);
				this.statements.set(sql, cached);
			}
			return cached;
		}
		const statement = this.database.prepare(sql);
		this.statements.set(sql, statement);
		if (this.statements.size > 256) {
			const oldest = this.statements.keys().next();
			if (!oldest.done) this.statements.delete(oldest.value);
		}
		return statement;
	}

	exec(sql: string): Promise<void> {
		return this.runWriteOperation(() => {
			this.database.exec(sql);
		});
	}
	run(sql: string, ...params: SqliteValue[]): Promise<void> {
		return this.runWriteOperation(() => {
			this.#prepared(sql).run(...params);
		});
	}
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
		return this.runWriteOperation(() => Number(this.#prepared(sql).run(...params).changes));
	}
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
		return this.runOperation(() => this.#prepared(sql).get(...params) as T | undefined);
	}
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		return this.runOperation(() => this.#prepared(sql).all(...params) as T[]);
	}
	protected abstract runOperation<T>(operation: () => T): Promise<T>;
	protected runWriteOperation<T>(operation: () => T): Promise<T> {
		return this.runOperation(operation);
	}
}

class TransactionStatements extends Statements {
	readonly #scope: TransactionScope;
	readonly #busyBudgetMs: number;
	constructor(
		database: DatabaseSync,
		statements: Map<string, StatementSync>,
		scope: TransactionScope,
		busyBudgetMs: number,
	) {
		super(database, statements);
		this.#scope = scope;
		this.#busyBudgetMs = busyBudgetMs;
	}
	protected async runOperation<T>(operation: () => T): Promise<T> {
		return runWithAsyncBusyRetry(this.#busyBudgetMs, () => {
			// A constraint can roll back the transaction even if its caller catches the error.
			if (!this.#scope.active || !this.database.isTransaction)
				throw new Error("SQLite transaction handle is no longer active");
			return operation();
		});
	}
}

export class NodeSqliteDatabase extends Statements implements SqliteDatabase {
	readonly persistent: boolean;
	readonly #queue = new OperationQueue();
	readonly #writeScope = new AsyncLocalStorage<TransactionScope>();
	readonly #mode: NodeSqliteMode;
	readonly #busyBudgetMs: number;
	readonly #writeLockKey?: string;
	readonly #writeLock?: PathWriteLock;
	readonly #groupCommit?: { readonly maxBatchSize: number; readonly maxDelayMs: number };
	readonly #pendingBatch: GroupCommitEntry[] = [];
	#batchScheduled = false;
	#batchTimer: ReturnType<typeof setTimeout> | undefined;
	#batchDrainPromise: Promise<void> | undefined;
	#groupCommitBatches = 0;
	#groupCommitTxCount = 0;
	#closing?: Promise<void>;
	#rollbackFailed = false;

	constructor(
		database: DatabaseSync,
		mode: NodeSqliteMode = "read-write",
		writeLockKey?: string,
		busyBudgetMs = 0,
		groupCommit?: boolean | SqliteGroupCommitOptions,
	) {
		super(database, new Map());
		const file = database.location();
		this.persistent = Boolean(file);
		const lockKey = writeLockKey ?? (file ? canonicalFilePath(file) : undefined);
		this.#mode = mode;
		this.#busyBudgetMs = Math.max(0, busyBudgetMs);
		if (mode === "read-write" && groupCommit) {
			const cfg = groupCommit === true ? {} : groupCommit;
			this.#groupCommit = {
				maxBatchSize:
					cfg.maxBatchSize !== undefined && Number.isFinite(cfg.maxBatchSize)
						? Math.max(1, Math.floor(cfg.maxBatchSize))
						: 32,
				maxDelayMs: Math.max(0, cfg.maxDelayMs ?? 2),
			};
		}
		if (mode === "read-write" && lockKey !== undefined) {
			this.#writeLockKey = lockKey;
			this.#writeLock = acquirePathWriteLock(lockKey);
		}
	}
	get readOnly(): boolean {
		return this.#mode === "read-only";
	}
	get groupCommitStats(): { readonly batches: number; readonly transactions: number } {
		return { batches: this.#groupCommitBatches, transactions: this.#groupCommitTxCount };
	}

	#scheduleGroupCommitFlush(): void {
		if (!this.#groupCommit || this.#batchScheduled || this.#batchDrainPromise) return;
		this.#batchScheduled = true;
		const trigger = () => {
			if (this.#batchTimer !== undefined) {
				clearTimeout(this.#batchTimer);
				this.#batchTimer = undefined;
			}
			this.#batchScheduled = false;
			void this.#drainGroupCommitQueue();
		};
		if (this.#pendingBatch.length >= this.#groupCommit.maxBatchSize || this.#groupCommit.maxDelayMs === 0) {
			setImmediate(trigger);
		} else {
			this.#batchTimer = setTimeout(trigger, this.#groupCommit.maxDelayMs);
		}
	}

	#drainGroupCommitQueue(): Promise<void> {
		if (this.#batchDrainPromise) return this.#batchDrainPromise;
		const group = this.#groupCommit;
		if (!group || !this.#pendingBatch.length) return Promise.resolve();
		const run = async () => {
			try {
				while (this.#pendingBatch.length) {
					await this.#commitBatch(this.#pendingBatch.splice(0, group.maxBatchSize));
				}
			} finally {
				this.#batchDrainPromise = undefined;
			}
		};
		this.#batchDrainPromise = run();
		return this.#batchDrainPromise;
	}

	async #commitBatch(batch: GroupCommitEntry[]): Promise<void> {
		const results: PromiseSettledResult<() => void>[] = [];
		try {
			await this.#transaction("BEGIN IMMEDIATE", async () => {
				for (const entry of batch) {
					await this.#execTransactionSql("SAVEPOINT tome_gc");
					try {
						const value = await entry.prepare();
						await this.#execTransactionSql("RELEASE SAVEPOINT tome_gc");
						results.push({ status: "fulfilled", value });
					} catch (error) {
						if (!this.database.isTransaction) throw error;
						try {
							this.database.exec("ROLLBACK TO SAVEPOINT tome_gc");
							this.database.exec("RELEASE SAVEPOINT tome_gc");
						} catch (rollbackError) {
							throw new AggregateError([error, rollbackError], "SQLite savepoint rollback failed");
						}
						results.push({ status: "rejected", reason: error });
					}
				}
			});
			this.#groupCommitBatches++;
			this.#groupCommitTxCount += batch.length;
		} catch (error) {
			for (const [i, entry] of batch.entries()) {
				const result = results[i];
				entry.reject(result?.status === "rejected" ? result.reason : error);
			}
			return;
		}
		for (const [i, entry] of batch.entries()) {
			const result = results[i];
			if (!result) entry.reject(new Error("Missing grouped transaction result"));
			else if (result.status === "fulfilled") result.value();
			else entry.reject(result.reason);
		}
	}

	#admissionError() {
		if (this.#writeScope.getStore()?.active) return new Error("Use the transaction executor inside its callback.");
		return this.#closing ? new Error("SQLite database is closed") : undefined;
	}

	/** Use the supplied executor for all operations inside the callback. */
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T> {
		const error = this.#admissionError();
		if (error) return Promise.reject(error);
		const group = this.#groupCommit;
		if (group) {
			return new Promise<T>((resolve, reject) => {
				this.#pendingBatch.push({
					prepare: AsyncLocalStorage.bind(async () => {
						const value = await this.#withHandle(callback);
						return () => resolve(value);
					}),
					reject,
				});
				if (this.#pendingBatch.length >= group.maxBatchSize && this.#batchTimer !== undefined) {
					clearTimeout(this.#batchTimer);
					this.#batchTimer = undefined;
					this.#batchScheduled = false;
					void this.#drainGroupCommitQueue();
				} else {
					this.#scheduleGroupCommitFlush();
				}
			});
		}
		return this.#transaction(this.readOnly ? "BEGIN" : "BEGIN IMMEDIATE", () => this.#withHandle(callback));
	}

	readTransaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T> {
		const error = this.#admissionError();
		if (error) return Promise.reject(error);
		return this.#transaction("BEGIN DEFERRED", () => this.#withHandle(callback, "snapshot"));
	}

	async #withHandle<T>(
		callback: (tx: SqliteExecutor) => Promise<T>,
		mode: "transaction" | "snapshot" = "transaction",
	): Promise<T> {
		const scope = { active: true };
		try {
			const tx = new TransactionStatements(this.database, this.statements, scope, this.#busyBudgetMs);
			// Snapshot readers may queue a separate write to await after the snapshot ends.
			return await (mode === "snapshot" ? callback(readOnly(tx)) : this.#writeScope.run(scope, callback, tx));
		} finally {
			scope.active = false;
		}
	}

	#execTransactionSql(sql: string): Promise<void> {
		return runWithAsyncBusyRetry(this.#busyBudgetMs, () => this.database.exec(sql));
	}

	#transaction<T>(begin: "BEGIN" | "BEGIN DEFERRED" | "BEGIN IMMEDIATE", work: () => Promise<T>): Promise<T> {
		return this.#schedule(begin === "BEGIN IMMEDIATE", async () => {
			await this.#execTransactionSql(begin);
			try {
				const result = await work();
				await this.#execTransactionSql("COMMIT");
				return result;
			} catch (error) {
				try {
					this.database.exec("ROLLBACK");
				} catch (rollback) {
					this.#rollbackFailed = this.database.isTransaction;
					throw new AggregateError([error, rollback], "SQLite transaction failed and rollback failed");
				}
				throw error;
			}
		});
	}

	/** Finish accepted operations, including any partial write batch. Reject new work as soon as close starts. */
	close(): Promise<void> {
		if (this.#writeScope.getStore()?.active)
			return Promise.reject(new Error("Cannot close SQLite inside a transaction."));
		this.#closing ??= this.#close();
		return this.#closing;
	}
	async #close() {
		clearTimeout(this.#batchTimer);
		this.#batchTimer = undefined;
		try {
			// Accepted batches can still use the queue after public entry points have closed.
			await this.#drainGroupCommitQueue();
			const close = () =>
				this.#queue.run(() => {
					this.statements.clear();
					try {
						if (!this.readOnly) this.database.exec("PRAGMA wal_checkpoint(PASSIVE)");
					} catch (error) {
						if (!isSqliteBusyError(error)) throw error;
					} finally {
						this.database.close();
					}
				});
			await (this.#writeLock ? this.#writeLock.queue.run(close) : close());
		} finally {
			this.#writeScope.disable();
			if (this.#writeLockKey !== undefined) releasePathWriteLock(this.#writeLockKey);
		}
	}
	#schedule<T>(write: boolean, operation: () => Promise<T>): Promise<T> {
		const run = () =>
			this.#queue.runAsync(() => {
				if (this.#rollbackFailed) throw new Error("SQLite rollback failed. Close and reopen the database.");
				return operation();
			});
		return write && this.#writeLock ? this.#writeLock.queue.runAsync(run) : run();
	}
	#statement<T>(write: boolean, operation: () => T): Promise<T> {
		const error = this.#admissionError();
		if (error) return Promise.reject(error);
		return this.#schedule(write, () => runWithAsyncBusyRetry(this.#busyBudgetMs, operation));
	}
	protected runOperation<T>(operation: () => T): Promise<T> {
		return this.#statement(false, operation);
	}
	protected override runWriteOperation<T>(operation: () => T): Promise<T> {
		return this.#statement(true, operation);
	}
}

export async function openNodeSqliteDatabase(
	path: string,
	options: NodeSqliteDatabaseOptions = {},
): Promise<NodeSqliteDatabase> {
	if (options.mode !== undefined && options.mode !== "read-only" && options.mode !== "read-write")
		throw new TypeError("Invalid SQLite access mode");
	if (options.readOnly !== undefined && typeof options.readOnly !== "boolean")
		throw new TypeError("SQLite readOnly access option must be a boolean");
	if (
		options.mode !== undefined &&
		options.readOnly !== undefined &&
		(options.mode === "read-only") !== options.readOnly
	) {
		throw new TypeError("Conflicting SQLite mode and readOnly access options");
	}
	const mode = options.mode ?? (options.readOnly === true ? "read-only" : "read-write");
	const checkpoint = options.walAutoCheckpointPages ?? 1000;
	if (!Number.isSafeInteger(checkpoint) || checkpoint < 0)
		throw new RangeError("SQLite walAutoCheckpointPages must be a non-negative safe integer");
	const timeout = options.busyTimeoutMs ?? 5000;
	if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 0)
		throw new RangeError("SQLite busyTimeoutMs must be a finite non-negative number");
	const syncSliceMs = Math.min(Math.max(0, timeout), MAX_SYNC_BUSY_SLICE_MS);
	if (mode === "read-only") {
		return new NodeSqliteDatabase(
			new DatabaseSync(path, { timeout: syncSliceMs, readOnly: true }),
			"read-only",
			undefined,
			timeout,
		);
	}
	const synchronous = options.synchronous === "FULL" ? "FULL" : "NORMAL";
	const group = options.groupCommit;
	const groupCommit = typeof group === "object" ? { ...group } : group;
	const directory = sqliteDirectory(path);
	if (directory !== undefined) await mkdir(directory, { recursive: true });
	const native = new DatabaseSync(path, { timeout: syncSliceMs });
	const adapter = new NodeSqliteDatabase(native, "read-write", undefined, timeout, groupCommit);
	try {
		await adapter.exec("PRAGMA journal_mode = WAL");
		await adapter.exec(`PRAGMA synchronous = ${synchronous}`);
		await adapter.exec(`PRAGMA wal_autocheckpoint = ${checkpoint}`);
		return adapter;
	} catch (error) {
		try {
			await adapter.close();
		} catch {
			process.emitWarning("Failed to close SQLite after setup failed.");
		}
		throw error;
	}
}

export type SqliteBackupOptions = {
	/** Overwrite `destinationPath` if it already exists. Defaults to `false`. */
	readonly overwrite?: boolean;
	/** Run `PRAGMA integrity_check` on the snapshot before committing it into place. Defaults to `true`. */
	readonly verifyIntegrity?: boolean;
	/** Busy timeout in ms when opening a source path. Defaults to `5000`. */
	readonly busyTimeoutMs?: number;
};

export type SqliteBackupResult = {
	readonly path: string;
	readonly bytes: number;
	/** True only when the snapshot passed the requested integrity check. */
	readonly integrityOk: boolean;
	readonly createdAt: number;
};

function sqlStringLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

function canonicalFilePath(targetPath: string): string {
	const resolved = resolve(targetPath);
	try {
		return realpathSync(resolved);
	} catch {
		try {
			return resolve(realpathSync(dirname(resolved)), basename(resolved));
		} catch {
			return resolved;
		}
	}
}

const journalSuffixes = ["-wal", "-shm", "-journal"];

function databaseFiles(path: string): string[] {
	return [path, ...journalSuffixes.map((suffix) => path + suffix)];
}

/**
 * Create a consistent, standalone SQLite backup snapshot using `VACUUM INTO` into a sibling
 * temporary file and optional `PRAGMA integrity_check`. Without hard links, a new destination
 * uses an exclusive copy. Wait for this call to finish before reading the file.
 * Safe to invoke online while WAL writers are active.
 */
export async function backupNodeSqliteDatabase(
	source: string | SqliteDatabase,
	destinationPath: string,
	options: SqliteBackupOptions = {},
): Promise<SqliteBackupResult> {
	if (typeof source !== "string") return snapshotDatabase(source, destinationPath, options);
	const db = await openNodeSqliteDatabase(source, {
		mode: "read-only",
		...(options.busyTimeoutMs === undefined ? {} : { busyTimeoutMs: options.busyTimeoutMs }),
	});
	try {
		return await snapshotDatabase(db, destinationPath, options);
	} finally {
		await db.close().catch(() => process.emitWarning("Could not close the SQLite backup source."));
	}
}

async function snapshotDatabase(
	db: SqliteDatabase,
	destination: string,
	options: SqliteBackupOptions,
): Promise<SqliteBackupResult> {
	const dest = resolve(destination);
	const overwrite = options.overwrite === true;
	const files = databaseFiles(dest);
	const rows = await db.all<{ name: string; file: string }>("PRAGMA database_list");
	const source = rows.find((row) => row.name === "main")?.file;
	if (source) {
		const protectedFiles = new Set(databaseFiles(canonicalFilePath(source)));
		if (files.some((file) => protectedFiles.has(canonicalFilePath(file)))) {
			throw new Error(`Backup destination cannot match source database or its journals: ${dest}`);
		}
	}
	if (!overwrite && files.some(existsSync)) {
		throw new Error(`Backup destination already exists: ${dest}`);
	}
	await mkdir(dirname(dest), { recursive: true });
	const tempPath = `${dest}.tmp-${randomUUID()}`;
	const temp = await open(tempPath, "wx", 0o600);
	try {
		await temp.close();
		await db.exec(`VACUUM INTO ${sqlStringLiteral(tempPath)}`);

		let integrityOk = false;
		if (options.verifyIntegrity !== false) {
			const verifyDb = await openNodeSqliteDatabase(tempPath, { mode: "read-only" });
			try {
				const row = await verifyDb.get<{ readonly integrity_check?: string }>("PRAGMA integrity_check");
				integrityOk = row?.integrity_check === "ok";
				if (!integrityOk) {
					throw new Error(`Backup integrity check failed: ${row?.integrity_check ?? "unknown error"}`);
				}
			} finally {
				await verifyDb.close();
			}
		}

		const info = await stat(tempPath);
		if (overwrite) {
			await Promise.all(journalSuffixes.map((suffix) => rm(dest + suffix, { force: true })));
			await rename(tempPath, dest);
		} else {
			try {
				await link(tempPath, dest).catch((error: unknown) => {
					const code = error instanceof Error && "code" in error ? error.code : undefined;
					if (code !== "EPERM" && code !== "EXDEV" && code !== "ENOTSUP" && code !== "EOPNOTSUPP") throw error;
					return copyFile(tempPath, dest, constants.COPYFILE_EXCL);
				});
			} catch (error) {
				if (error instanceof Error && "code" in error && error.code === "EEXIST")
					throw new Error(`Backup destination already exists: ${dest}`, { cause: error });
				throw error;
			}
			await rm(tempPath, { force: true });
		}
		return {
			path: dest,
			bytes: info.size,
			integrityOk,
			createdAt: Date.now(),
		};
	} catch (error) {
		await rm(tempPath, { force: true }).catch(() =>
			process.emitWarning("Could not remove a temporary SQLite backup."),
		);
		throw error;
	}
}
