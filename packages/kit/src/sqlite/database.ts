export type SqliteValue = null | number | bigint | string | Uint8Array;

export const sqliteBlobCopies = new WeakMap<SqliteExecutor, (bytes: Uint8Array) => Uint8Array>();

/** Capture bound byte values before deferring a statement. Scalar-only lists need no copy. */
export function withSqliteBindings<T>(
	values: readonly SqliteValue[],
	submit: (captured: readonly SqliteValue[]) => Promise<T>,
	executor?: SqliteExecutor,
): Promise<T> {
	try {
		let snapshot: SqliteValue[] | undefined;
		for (let i = 0; i < values.length; i++) {
			const value = values[i];
			if (!(value instanceof Uint8Array)) continue;
			snapshot ??= values.slice();
			const copy = executor && sqliteBlobCopies.get(executor);
			snapshot[i] = copy ? copy(value) : new Uint8Array(value);
		}
		return submit(snapshot ?? values);
	} catch (error) {
		return Promise.reject(error);
	}
}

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

/** Bind a consistent reader, including for adapters that only implement a writer transaction. */
export function snapshotReader(
	db: Pick<SqliteDatabase, "transaction" | "readTransaction">,
): SqliteDatabase["transaction"] {
	return (db.readTransaction ?? db.transaction).bind(db);
}

// Unary plus keeps changes to a bound limit from expiring a prepared SQLite statement.
export const BOUND_LIMIT = "LIMIT +?";
