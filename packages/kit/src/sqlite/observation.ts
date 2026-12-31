import { raceWithAbort } from "../platform.ts";
import { isPureReadSql, readOnly } from "./read-only.ts";
import { detachOnce, notifyObserver } from "../state/observer.ts";
import { BACKGROUND_CONTEXT, withCancel, type Context } from "../context/index.ts";
import {
	openState,
	type ObservationCursor,
	type ObservationPosition,
	type ObservationSnapshot,
	type SnapshotSource,
} from "../state/index.ts";
import { withSqliteBindings, type SqliteDatabase, type SqliteExecutor, type SqliteValue } from "./database.ts";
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

export async function changeCount(sql: SqliteExecutor): Promise<number> {
	const row = await sql.get<{ n: number }>("SELECT total_changes() AS n");
	if (!row) throw new Error("SQLite change count is unavailable");
	return row.n;
}

/** Row mutations and their observation revision commit in the same native transaction. */
export class ObservedSqliteDatabase implements SqliteDatabase {
	readonly persistent?: boolean;
	readonly #database: SqliteDatabase;
	readonly #prefix: string;
	readonly #retain: number;
	readonly #listeners: Set<() => unknown>;
	readonly #ownedListeners = new Map<() => unknown, () => void>();
	readonly #readOnly: boolean;
	readonly #ownsDatabase: boolean;
	#closing?: Promise<void>;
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
		if (this.#closing) throw new Error("Observation database is closed");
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
		const signal = context?.abortSignal;
		signal?.throwIfAborted();
		return raceWithAbort(this.#position(this.#database), signal);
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
		const signal = context?.abortSignal;
		signal?.throwIfAborted();
		const snapshot = this.readTransaction(async (sql) => {
			signal?.throwIfAborted();
			const value = await raceWithAbort(Promise.resolve(read(sql)), signal);
			const position = await this.#position(sql);
			return { ...position, value };
		});
		return raceWithAbort(snapshot, signal);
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
		const current = this.#ownedListeners.get(listener);
		if (current) return current;
		const entry = () => listener();
		const detach = detachOnce(() => {
			this.#listeners.delete(entry);
			this.#ownedListeners.delete(listener);
		});
		this.#listeners.add(entry);
		this.#ownedListeners.set(listener, detach);
		return detach;
	}
	readonly #subscribers = new Set<{ changed: () => void; ended: (reason?: unknown) => void }>();
	#stopObserving: (() => void) | undefined;
	#endObservation(reason?: unknown) {
		this.#stopObserving?.();
		this.#stopObserving = undefined;
		const previous = [...this.#subscribers];
		this.#subscribers.clear();
		for (const { ended } of previous) notifyObserver(() => ended(reason));
	}
	/** A single journal watch covers all live handles on this database. */
	observeCommits(changed: () => void, ended: (reason?: unknown) => void) {
		this.#checkOpen();
		const entry = { changed, ended };
		this.#subscribers.add(entry);
		if (!this.#stopObserving) {
			const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
			this.#stopObserving = cancel;
			const finish = (reason?: unknown) => {
				if (this.#stopObserving === cancel) this.#endObservation(reason);
			};
			void this.#observe(context).then(finish, finish);
		}
		return () => {
			if (this.#subscribers.delete(entry) && !this.#subscribers.size) this.#endObservation();
		};
	}
	async #observe(context: Context) {
		const changes = await openState(
			{
				position: (ctx) => this.position(ctx),
				read: async (ctx) => ({ ...(await this.position(ctx)), value: null }),
				subscribe: (listener) => this.subscribeChanges(listener),
			},
			{},
			context,
		);
		if (context.abortSignal?.aborted) return;
		const refresh = () => {
			for (const entry of [...this.#subscribers]) if (this.#subscribers.has(entry)) notifyObserver(entry.changed);
		};
		changes.subscribe(refresh);
		// A peer could commit between registration and the first journal read.
		refresh();
		const end = await changes.closed;
		if ("error" in end) throw end.error;
	}
	async readCommits(
		after: ObservationCursor,
		limit = 100,
	): Promise<readonly { readonly revision: number; readonly committedAt: number }[]> {
		this.#checkOpen();
		const { source, revision } = after;
		if (!Number.isSafeInteger(revision) || revision < 0 || typeof source !== "string")
			throw new TypeError("Invalid observation cursor");
		if (!Number.isSafeInteger(limit) || limit < 1)
			throw new RangeError("Commit page limit must be a positive integer");
		return this.#runReadTransaction(async (sql) => {
			const position = await this.#position(sql);
			if (
				source !== position.cursor.source ||
				revision < position.retainedFrom ||
				revision > position.cursor.revision
			)
				throw new Error("Observation cursor expired or belongs to another source; acquire a new snapshot");
			const rows = await sql.all<{ revision: number; committed_at: number }>(
				`SELECT revision, committed_at FROM ${this.#prefix}commits WHERE revision > ? ORDER BY revision LIMIT +?`,
				revision,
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
				const row = await sql.get<{ revision: number; retained_from: number }>(
					`UPDATE ${this.#prefix}metadata SET revision = revision + 1 WHERE singleton = 1 RETURNING revision, retained_from`,
				);
				if (!row) throw new Error("Observation journal metadata is missing");
				if (!Number.isSafeInteger(row.revision))
					throw new RangeError("Observation revision exceeded the safe integer range");
				const inserted = await sql.runCounted(
					`INSERT INTO ${this.#prefix}commits VALUES (?, ?)`,
					row.revision,
					Date.now(),
				);
				if (inserted !== 1) throw new Error("Observation journal insert failed");
				const floor = row.revision - this.#retain;
				if (floor > row.retained_from) {
					const removed = await sql.runCounted(`DELETE FROM ${this.#prefix}commits WHERE revision <= ?`, floor);
					if (removed !== floor - row.retained_from) throw new Error("Observation journal trim failed");
					const advanced = await sql.runCounted(
						`UPDATE ${this.#prefix}metadata SET retained_from = ? WHERE singleton = 1`,
						floor,
					);
					if (advanced !== 1) throw new Error("Observation journal retention update failed");
				}
			}
			return value;
		});
		if (changed)
			for (const listener of [...this.#listeners]) {
				if (this.#listeners.has(listener)) notifyObserver(listener);
			}
		return result;
	}
	exec(sql: string): Promise<void> {
		return this.transaction((tx) => tx.exec(sql));
	}
	run(sql: string, ...params: SqliteValue[]): Promise<void> {
		return withSqliteBindings(params, (args) => this.transaction((tx) => tx.run(sql, ...args)), this.#database);
	}
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number> {
		return withSqliteBindings(
			params,
			(args) => this.transaction((tx) => tx.runCounted(sql, ...args)),
			this.#database,
		);
	}
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined> {
		this.#checkOpen();
		if (this.#readOnly) return readOnly(this.#database).get<T>(sql, ...params);
		if (isPureReadSql(sql)) return this.#database.get<T>(sql, ...params);
		return withSqliteBindings(params, (args) => this.transaction((tx) => tx.get<T>(sql, ...args)), this.#database);
	}
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		this.#checkOpen();
		if (this.#readOnly) return readOnly(this.#database).all<T>(sql, ...params);
		if (isPureReadSql(sql)) return this.#database.all<T>(sql, ...params);
		return withSqliteBindings(params, (args) => this.transaction((tx) => tx.all<T>(sql, ...args)), this.#database);
	}
	close(): Promise<void> {
		if (this.#closing) return this.#closing;
		for (const detach of this.#ownedListeners.values()) detach();
		this.#closing = this.#ownsDatabase ? this.#database.close() : Promise.resolve();
		this.#endObservation();
		return this.#closing;
	}
}

export const openObservedSqliteDatabase = ObservedSqliteDatabase.open;
export const sqliteDatabaseIdentity = ObservedSqliteDatabase.identity;
