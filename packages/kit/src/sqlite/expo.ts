import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "./database.ts";
import { readOnly } from "./read-only.ts";
import { OperationQueue } from "./operation-queue.ts";

type ExpoBinding = Exclude<SqliteValue, bigint>;

/** The subset of expo-sqlite used by tome. Give the adapter its own connection. */
export interface ExpoSqliteConnection {
	readonly databasePath: string;
	/** After a statement fails, an adapter without this method must abort the callback's transaction. */
	isInTransactionAsync?(): Promise<boolean>;
	execAsync(sql: string): Promise<void>;
	runAsync(sql: string, params: ExpoBinding[]): Promise<{ changes: number }>;
	getFirstAsync(sql: string, params: ExpoBinding[]): Promise<object | null>;
	getAllAsync(sql: string, params: ExpoBinding[]): Promise<object[]>;
	closeAsync(): Promise<void>;
}

function bind(value: SqliteValue): ExpoBinding {
	if (typeof value === "bigint") {
		const n = Number(value);
		if (!Number.isSafeInteger(n)) throw new RangeError("Cannot bind integer without losing precision");
		return n;
	}
	return value instanceof Uint8Array ? new Uint8Array(value) : value;
}

/** Owns the connection, serializing all access including across awaited transaction callbacks. */
export async function openExpoSqliteDatabase(
	connection: ExpoSqliteConnection,
): Promise<SqliteDatabase & Required<Pick<SqliteDatabase, "readTransaction">>> {
	const queue = new OperationQueue();
	let closing: Promise<void> | undefined;
	let rollbackFailed = false;
	const schedule = <T>(op: () => Promise<T>) => {
		if (closing) return Promise.reject<T>(new Error("SQLite connection closed"));
		return queue.runAsync(() => {
			if (rollbackFailed) throw new Error("SQLite rollback failed. Close and reopen the database.");
			return op();
		});
	};
	function executor(run: typeof schedule): SqliteExecutor {
		return {
			exec: (sql) => run(() => connection.execAsync(sql)),
			run: async (sql, ...args) => {
				const values = args.map(bind);
				return run(async () => {
					await connection.runAsync(sql, values);
				});
			},
			runCounted: async (sql, ...args) => {
				const values = args.map(bind);
				return run(async () => (await connection.runAsync(sql, values)).changes);
			},
			get: async <T extends object>(sql: string, ...args: SqliteValue[]) => {
				const values = args.map(bind);
				return run(async () => ((await connection.getFirstAsync(sql, values)) ?? undefined) as T | undefined);
			},
			all: async <T extends object>(sql: string, ...args: SqliteValue[]) => {
				const values = args.map(bind);
				return run(async () => (await connection.getAllAsync(sql, values)) as T[]);
			},
		};
	}
	function transaction<T>(reader: boolean, callback: (tx: SqliteExecutor) => Promise<T>) {
		return schedule(async () => {
			await connection.execAsync(reader ? "BEGIN" : "BEGIN IMMEDIATE");
			const statements = new OperationQueue();
			let active = true;
			let valid: boolean | undefined = true;
			// Do not send the next queued statement until SQLite confirms that the previous one left the transaction open.
			const run: typeof schedule = (op) =>
				statements.runAsync(async () => {
					if (!active || !valid) throw new Error("SQLite transaction expired");
					try {
						return await op();
					} catch (error) {
						valid = undefined;
						valid = await connection.isInTransactionAsync?.();
						throw error;
					}
				});
			try {
				const tx = executor(run);
				const result = await callback(reader ? readOnly(tx) : tx);
				active = false;
				await statements.runAsync(() => {
					if (!valid) throw new Error("SQLite transaction expired");
					return connection.execAsync("COMMIT");
				});
				return result;
			} catch (error) {
				active = false;
				try {
					await statements.runAsync(async () => {
						if (valid !== false) await connection.execAsync("ROLLBACK");
					});
				} catch (rollback) {
					rollbackFailed = true;
					throw new AggregateError([error, rollback], "SQLite transaction failed and rollback failed");
				}
				throw error;
			}
		});
	}
	try {
		await connection.execAsync(
			"PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON",
		);
	} catch (error) {
		await connection.closeAsync();
		throw error;
	}
	return {
		...executor(schedule),
		persistent: Boolean(connection.databasePath && connection.databasePath !== ":memory:"),
		transaction: (callback) => transaction(false, callback),
		readTransaction: (callback) => transaction(true, callback),
		close: () => (closing ??= queue.runAsync(() => connection.closeAsync())),
	};
}
