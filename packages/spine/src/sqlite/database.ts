export type SqliteValue = null | number | bigint | string | Uint8Array;

export interface SqliteExecutor {
	exec(sql: string): Promise<void>;
	run(sql: string, ...params: SqliteValue[]): Promise<void>;
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number>;
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined>;
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]>;
}

export interface SqliteDatabase extends SqliteExecutor {
	/** The database survives closing its connection and reopening in another process. */
	readonly persistent?: boolean;
	/** This adapter refuses writes; wrappers may restrict access further but cannot widen it. */
	readonly readOnly?: boolean;
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	/** Optional deferred read-only transaction that takes a consistent snapshot without acquiring a write lock. */
	readTransaction?<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	/** Observe journaled changes, including writes from another process. End if the journal stops. */
	observeCommits?(changed: () => void, ended: (reason?: unknown) => void): () => void;
	close(): Promise<void>;
}

// Unary plus keeps changes to a bound limit from expiring a prepared SQLite statement.
export const BOUND_LIMIT = "LIMIT +?";
