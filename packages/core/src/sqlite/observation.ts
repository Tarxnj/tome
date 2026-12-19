import { notifyObserver } from "../engine/run-observer.ts";
import type { Context } from "../context/index.ts";
import type { ObservationCursor, ObservationPosition, ObservationSnapshot, SnapshotSource } from "../snapshots.ts";
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "./database.ts";
import { validateSqliteSchemaPrefix } from "./schema-prefix.ts";

export type SqliteObservationOptions = {
	readonly prefix?: string;
	readonly retainRevisions?: number;
	/** Validate an existing journal without creating, migrating or repairing it. */
	readonly readOnly?: boolean;
};
type Metadata = { source: string; revision: number; retained_from: number };
const databaseIdentities = new WeakMap<object, object>();
const identityTokens = new WeakSet<object>();
const sharedListeners = new WeakMap<object, Map<string, Set<() => unknown>>>();

function listenersFor(identity: object, prefix: string): Set<() => unknown> {
	let byPrefix = sharedListeners.get(identity);
	if (byPrefix === undefined) {
		byPrefix = new Map();
		sharedListeners.set(identity, byPrefix);
	}
	let set = byPrefix.get(prefix);
	if (set === undefined) {
		set = new Set();
		byPrefix.set(prefix, set);
	}
	return set;
}

function skipSqlTrivia(sql: string, index: number): number {
	while (index < sql.length) {
		const ch = sql.charAt(index);
		if (/\s/.test(ch)) {
			index++;
			continue;
		}
		if (ch === "-" && sql[index + 1] === "-") {
			index += 2;
			while (index < sql.length && sql[index] !== "\n") index++;
			continue;
		}
		if (ch === "/" && sql[index + 1] === "*") {
			index += 2;
			while (index < sql.length && !(sql[index] === "*" && sql[index + 1] === "/")) index++;
			index = Math.min(sql.length, index + 2);
			continue;
		}
		break;
	}
	return index;
}

function readSqlWord(sql: string, index: number): { readonly word: string; readonly next: number } {
	let end = index;
	while (end < sql.length && /[A-Za-z0-9_$]/.test(sql.charAt(end))) end++;
	return { word: sql.slice(index, end).toUpperCase(), next: end };
}

function skipQuotedSql(sql: string, index: number): number {
	const end = sql[index] === "[" ? "]" : sql.charAt(index);
	let i = index + 1;
	while (i < sql.length) {
		if (sql[i++] !== end) continue;
		if (end === "]" || sql[i] !== end) break;
		i++;
	}
	return i;
}

function isReadOnlyWithSql(statement: string, startIndex: number): boolean {
	let i = startIndex;
	let depth = 0;
	while (i < statement.length) {
		i = skipSqlTrivia(statement, i);
		if (i >= statement.length) return false;
		const ch = statement.charAt(i);
		if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
			i = skipQuotedSql(statement, i);
			continue;
		}
		if (ch === "(") {
			depth++;
			i++;
			continue;
		}
		if (ch === ")") {
			if (depth === 0) return false;
			depth--;
			i++;
			if (depth === 0) {
				i = skipSqlTrivia(statement, i);
				if (i >= statement.length) return false;
				if (statement[i] === ",") {
					i++;
					continue;
				}
				const next = readSqlWord(statement, i);
				if (next.word === "AS") {
					i = next.next;
					continue;
				}
				return next.word === "SELECT" || next.word === "VALUES";
			}
			continue;
		}
		i++;
	}
	return false;
}

function hasMultipleSqlStatements(statement: string): boolean {
	let i = 0;
	while (i < statement.length) {
		i = skipSqlTrivia(statement, i);
		if (i >= statement.length) return false;
		const ch = statement.charAt(i);
		if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
			i = skipQuotedSql(statement, i);
			continue;
		}
		if (ch === ";") return skipSqlTrivia(statement, i + 1) < statement.length;
		i++;
	}
	return false;
}

function isPureReadSql(statement: string): boolean {
	if (hasMultipleSqlStatements(statement)) return false;
	const first = readSqlWord(statement, skipSqlTrivia(statement, 0));
	if (first.word === "SELECT" || first.word === "VALUES" || first.word === "EXPLAIN") return true;
	if (first.word === "WITH") return isReadOnlyWithSql(statement, first.next);
	if (first.word === "PRAGMA") return !statement.includes("=");
	return false;
}

async function changeCount(sql: SqliteExecutor): Promise<number> {
	const row = await sql.get<{ n: number }>("SELECT total_changes() AS n");
	if (!row) throw new Error("SQLite change count is unavailable");
	return row.n;
}

function readOnly(sql: SqliteExecutor): SqliteExecutor {
	const reject = async (): Promise<never> => {
		throw new Error("Cannot mutate an observation reader or snapshot");
	};
	const query = (statement: string) => {
		if (hasMultipleSqlStatements(statement))
			throw new Error("Observation readers accept a single SELECT or WITH query only");
		const first = readSqlWord(statement, skipSqlTrivia(statement, 0));
		if (first.word !== "SELECT" && first.word !== "VALUES" && first.word !== "WITH")
			throw new Error("Observation readers accept SELECT or WITH queries only");
		if (first.word === "WITH" && !isReadOnlyWithSql(statement, first.next))
			throw new Error("Cannot mutate an observation reader or snapshot");
	};
	return {
		exec: reject,
		run: reject,
		runCounted: reject,
		get: async (statement, ...params) => {
			query(statement);
			return sql.get(statement, ...params);
		},
		all: async (statement, ...params) => {
			query(statement);
			return sql.all(statement, ...params);
		},
	};
}

/** Row mutations and their observation revision commit in the same native transaction. */
export class ObservedSqliteDatabase implements SqliteDatabase {
	readonly persistent?: boolean;
	readonly #database: SqliteDatabase;
	readonly #prefix: string;
	readonly #retain: number;
	readonly #listeners: Set<() => unknown>;
	readonly #ownedListeners = new Map<() => unknown, () => unknown>();
	readonly #readOnly: boolean;
	readonly #ownsDatabase: boolean;
	#closed = false;
	/** Identity of the supplied adapter, for same-connection atomic transaction participants. */
	static identity(database: object): object {
		if (database instanceof ObservedSqliteDatabase) return ObservedSqliteDatabase.identity(database.#database);
		if (identityTokens.has(database)) return database;
		let token = databaseIdentities.get(database);
		if (token === undefined) {
			token = Object.freeze({});
			databaseIdentities.set(database, token);
			identityTokens.add(token);
		}
		return token;
	}
	private constructor(
		database: SqliteDatabase,
		prefix: string,
		retain: number,
		readOnly: boolean,
		ownsDatabase: boolean,
	) {
		this.#database = database;
		this.#prefix = prefix;
		this.#retain = retain;
		this.#readOnly = readOnly;
		this.#ownsDatabase = ownsDatabase;
		this.#listeners = listenersFor(ObservedSqliteDatabase.identity(database), prefix);
		if (database.persistent !== undefined) this.persistent = database.persistent;
	}
	static async open(
		database: SqliteDatabase,
		options: SqliteObservationOptions = {},
	): Promise<ObservedSqliteDatabase> {
		if (options.readOnly !== undefined && typeof options.readOnly !== "boolean")
			throw new TypeError("SQLite readOnly access option must be a boolean");
		if (database.readOnly === true && options.readOnly === false)
			throw new TypeError("Cannot open a read-only SQLite adapter with writable access");
		const previous = database instanceof ObservedSqliteDatabase ? database : undefined;
		const prefix = options.prefix ?? (previous === undefined ? "tome_observation_" : previous.#prefix);
		validateSqliteSchemaPrefix(prefix);
		const retain = options.retainRevisions ?? (previous === undefined ? 1000 : previous.#retain);
		if (!Number.isSafeInteger(retain) || retain < 1)
			throw new RangeError("Observation retention must be a positive integer");
		const reader = options.readOnly ?? database.readOnly ?? false;
		if (previous) {
			previous.#checkOpen();
			if (prefix === previous.#prefix && retain === previous.#retain && reader === previous.#readOnly)
				return previous;
			database = previous.#database;
		}
		if (reader) {
			const tableExists = await database.get<{ found: number }>(
				"SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
				`${prefix}metadata`,
			);
			if (!tableExists || !(await database.get(`SELECT source FROM ${prefix}metadata WHERE singleton = 1`)))
				throw new Error("Observation journal is missing; open a writer before opening a reader");
		} else
			await database.transaction(async (sql) => {
				await sql.exec(`CREATE TABLE IF NOT EXISTS ${prefix}metadata (
					singleton INTEGER PRIMARY KEY CHECK(singleton = 1), source TEXT NOT NULL,
					revision INTEGER NOT NULL, retained_from INTEGER NOT NULL) STRICT`);
				await sql.exec(`CREATE TABLE IF NOT EXISTS ${prefix}commits (
					revision INTEGER PRIMARY KEY, committed_at INTEGER NOT NULL) STRICT`);
				await sql.run(
					`INSERT OR IGNORE INTO ${prefix}metadata VALUES (1, ?, 0, 0)`,
					globalThis.crypto.randomUUID(),
				);
			});
		return new ObservedSqliteDatabase(database, prefix, retain, reader, previous === undefined);
	}
	#checkOpen(): void {
		if (this.#closed) throw new Error("Observation database is closed");
	}
	get readOnly(): boolean {
		return this.#readOnly;
	}
	async #position(sql: SqliteExecutor): Promise<ObservationPosition> {
		const row = await sql.get<Metadata>(
			`SELECT source, revision, retained_from FROM ${this.#prefix}metadata WHERE singleton = 1`,
		);
		if (!row) throw new Error("Observation journal metadata is missing");
		return { cursor: { source: row.source, revision: row.revision }, retainedFrom: row.retained_from };
	}
	position(context?: Context): Promise<ObservationPosition> {
		this.#checkOpen();
		context?.abortSignal?.throwIfAborted();
		return this.#position(this.#database);
	}
	#runReadTransaction<T>(callback: (sql: SqliteExecutor) => Promise<T>): Promise<T> {
		if (this.#database.readTransaction) return this.#database.readTransaction(callback);
		return this.#database.transaction(callback);
	}
	readTransaction<T>(callback: (sql: SqliteExecutor) => Promise<T>): Promise<T> {
		this.#checkOpen();
		return this.#runReadTransaction(async (sql) => {
			const before = await changeCount(sql);
			const value = await callback(readOnly(sql));
			if ((await changeCount(sql)) !== before) throw new Error("Cannot mutate a read-only transaction");
			return value;
		});
	}
	readObservation<T>(read: (sql: SqliteExecutor) => Promise<T>, context?: Context): Promise<ObservationSnapshot<T>> {
		context?.abortSignal?.throwIfAborted();
		return this.readTransaction(async (sql) => {
			const value = await read(sql);
			const position = await this.#position(sql);
			return { ...position, value };
		});
	}
	source<T>(read: (sql: SqliteExecutor) => Promise<T>): SnapshotSource<T> {
		return {
			read: (context) => this.readObservation(read, context),
			position: (context) => this.position(context),
			subscribe: (listener) => this.subscribeChanges(listener),
		};
	}
	subscribeChanges(listener: () => void | Promise<void>): () => void {
		this.#checkOpen();
		let entry = this.#ownedListeners.get(listener);
		if (entry === undefined) {
			entry = () => listener();
			this.#listeners.add(entry);
			this.#ownedListeners.set(listener, entry);
		}
		const registered = entry;
		return () => {
			if (this.#ownedListeners.get(listener) !== registered) return;
			this.#listeners.delete(registered);
			this.#ownedListeners.delete(listener);
		};
	}
	async readCommits(
		after: ObservationCursor,
		limit = 100,
	): Promise<readonly { readonly revision: number; readonly committedAt: number }[]> {
		this.#checkOpen();
		if (!Number.isSafeInteger(after.revision) || after.revision < 0 || typeof after.source !== "string")
			throw new TypeError("Invalid observation cursor");
		if (!Number.isSafeInteger(limit) || limit < 1)
			throw new RangeError("Commit page limit must be a positive integer");
		return this.#runReadTransaction(async (sql) => {
			const position = await this.#position(sql);
			if (
				after.source !== position.cursor.source ||
				after.revision < position.retainedFrom ||
				after.revision > position.cursor.revision
			)
				throw new Error("Observation cursor expired or belongs to another source; acquire a new snapshot");
			const rows = await sql.all<{ revision: number; committed_at: number }>(
				`SELECT revision, committed_at FROM ${this.#prefix}commits WHERE revision > ? ORDER BY revision LIMIT +?`,
				after.revision,
				limit,
			);
			return rows.map((row) => ({ revision: row.revision, committedAt: row.committed_at }));
		});
	}
	async transaction<T>(callback: (sql: SqliteExecutor) => Promise<T>): Promise<T> {
		this.#checkOpen();
		let changed = false;
		const result = await this.#database.transaction(async (sql) => {
			const before = await changeCount(sql);
			const value = await callback(this.#readOnly ? readOnly(sql) : sql);
			changed = (await changeCount(sql)) !== before;
			if (changed) {
				if (this.#readOnly) throw new Error("Cannot mutate an observation reader");
				const row = await sql.get<{ revision: number }>(
					`UPDATE ${this.#prefix}metadata SET revision = revision + 1 WHERE singleton = 1 RETURNING revision`,
				);
				if (!row) throw new Error("Observation journal metadata is missing");
				if (!Number.isSafeInteger(row.revision))
					throw new RangeError("Observation revision exceeded the safe integer range");
				await sql.run(`INSERT INTO ${this.#prefix}commits VALUES (?, ?)`, row.revision, Date.now());
				const floor = Math.max(0, row.revision - this.#retain);
				await sql.run(`DELETE FROM ${this.#prefix}commits WHERE revision <= ?`, floor);
				await sql.run(
					`UPDATE ${this.#prefix}metadata SET retained_from = MAX(retained_from, ?) WHERE singleton = 1`,
					floor,
				);
			}
			return value;
		});
		if (changed)
			for (const listener of [...this.#listeners]) {
				notifyObserver(listener);
			}
		return result;
	}
	exec(sql: string): Promise<void> {
		return this.transaction((tx) => tx.exec(sql));
	}
	run(sql: string, ...params: SqliteValue[]): Promise<void> {
		return this.transaction((tx) => tx.run(sql, ...params));
	}
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
		return this.transaction((tx) => tx.runCounted(sql, ...params));
	}
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
		this.#checkOpen();
		if (this.#readOnly) return readOnly(this.#database).get<T>(sql, ...params);
		if (isPureReadSql(sql)) return this.#database.get<T>(sql, ...params);
		return this.transaction((tx) => tx.get<T>(sql, ...params));
	}
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		this.#checkOpen();
		if (this.#readOnly) return readOnly(this.#database).all<T>(sql, ...params);
		if (isPureReadSql(sql)) return this.#database.all<T>(sql, ...params);
		return this.transaction((tx) => tx.all<T>(sql, ...params));
	}
	close(): Promise<void> {
		if (this.#closed) return Promise.resolve();
		this.#closed = true;
		for (const entry of this.#ownedListeners.values()) this.#listeners.delete(entry);
		this.#ownedListeners.clear();
		return this.#ownsDatabase ? this.#database.close() : Promise.resolve();
	}
}

export const openObservedSqliteDatabase = ObservedSqliteDatabase.open;
export const sqliteDatabaseIdentity = ObservedSqliteDatabase.identity;
