import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "./database.ts";
import { OperationQueue } from "./operation-queue.ts";

type ExpoBinding = Exclude<SqliteValue, bigint>;

/** The subset of expo-sqlite used by tome. Give the adapter its own connection. */
export interface ExpoSqliteConnection {
	readonly databasePath: string;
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
	const schedule = <T>(op: () => Promise<T>) =>
		closing ? Promise.reject<T>(new Error("SQLite connection closed")) : queue.runAsync(op);
	function executor(run: typeof schedule): SqliteExecutor {
		return {
			exec: (sql) => run(() => connection.execAsync(sql)),
			run: (sql, ...args) =>
				run(async () => {
					await connection.runAsync(sql, args.map(bind));
				}),
			runCounted: (sql, ...args) => run(async () => (await connection.runAsync(sql, args.map(bind))).changes),
			get: <T extends object>(sql: string, ...args: SqliteValue[]) =>
				run(async () => ((await connection.getFirstAsync(sql, args.map(bind))) ?? undefined) as T | undefined),
			all: <T extends object>(sql: string, ...args: SqliteValue[]) =>
				run(async () => (await connection.getAllAsync(sql, args.map(bind))) as T[]),
		};
	}
	function transaction<T>(reader: boolean, callback: (tx: SqliteExecutor) => Promise<T>) {
		return schedule(async () => {
			if (reader) await connection.execAsync("PRAGMA query_only=ON");
			try {
				await connection.execAsync(reader ? "BEGIN" : "BEGIN IMMEDIATE");
				let active = true;
				try {
					const result = await callback(
						executor(async (op) => {
							if (!active) throw new Error("SQLite transaction expired");
							return op();
						}),
					);
					active = false;
					await connection.execAsync("COMMIT");
					return result;
				} catch (error) {
					active = false;
					await connection.execAsync("ROLLBACK");
					throw error;
				}
			} finally {
				if (reader) await connection.execAsync("PRAGMA query_only=OFF");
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
