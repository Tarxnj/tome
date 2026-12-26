import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	fsyncSync,
	mkdirSync,
	lstatSync,
	readlinkSync,
	type Stats,
	openSync,
	readFileSync,
	realpathSync,
	truncateSync,
	writeSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { constants, DatabaseSync, type Session } from "node:sqlite";
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "../database.ts";
import { OperationQueue } from "../operation-queue.ts";

type Operation = { readonly sql: string } | { readonly changeset: string };
type JournalCommit = {
	readonly format: "tome-sqlite-jsonl-v1";
	readonly sequence: number;
	readonly previous: string;
	readonly operations: readonly Operation[];
};

function digest(commit: JournalCommit): string {
	return createHash("sha256").update(JSON.stringify(commit)).digest("hex");
}

function statementKind(sql: string): "schema" | "data" {
	let plain = "";
	for (let i = 0; i < sql.length; i++) {
		const c = sql.charAt(i);
		if (c === "'" || c === '"' || c === "`" || c === "[") {
			const end = c === "[" ? "]" : c;
			plain += " quoted ";
			for (i++; i < sql.length; i++) {
				if (sql[i] !== end) continue;
				if (end !== "]" && sql[i + 1] === end) {
					i++;
					continue;
				}
				break;
			}
			if (i === sql.length) throw new Error("Unterminated SQL quote");
		} else if (c === ";" || (c === "-" && sql[i + 1] === "-") || (c === "/" && sql[i + 1] === "*")) {
			throw new Error("JSONL SQLite requires one SQL statement without comments or semicolons");
		} else plain += c;
	}
	if (/^\s*(?:CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s|ALTER\s+TABLE\s+\w+\s+ADD\s+COLUMN\s)/i.test(plain)) {
		if (/\b(?:AUTOINCREMENT)\b|\bAS\s+SELECT\b/i.test(plain))
			throw new Error("AUTOINCREMENT and CREATE AS SELECT are unsupported by JSONL SQLite");
		return "schema";
	}
	if (/^\s*(SELECT|WITH|INSERT|UPDATE|DELETE|REPLACE)\b/i.test(plain)) return "data";
	throw new Error("Unsupported JSONL SQLite statement (only queries, row writes, CREATE TABLE/INDEX and ADD COLUMN)");
}

function validateTables(db: DatabaseSync, knownTables?: Set<string>): void {
	if (db.prepare("SELECT 1 FROM sqlite_temp_schema WHERE type = 'table'").get())
		throw new Error("JSONL SQLite does not support temporary tables");
	for (const table of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()) {
		if (typeof table.name !== "string") throw new Error("Invalid SQLite table name");
		const columns = db.prepare("SELECT * FROM pragma_table_info(?)").all(table.name);
		const keys = columns.filter((column) => Number(column.pk) > 0);
		const indexedKey = db.prepare("SELECT 1 FROM pragma_index_list(?) WHERE origin = 'pk'").get(table.name);
		if (
			keys.length === 0 ||
			keys.some(
				(key) =>
					key.notnull !== 1 &&
					!(
						keys.length === 1 &&
						typeof key.type === "string" &&
						key.type.toUpperCase() === "INTEGER" &&
						indexedKey === undefined
					),
			)
		) {
			throw new Error(`JSONL SQLite requires a non-null primary key: ${table.name}`);
		}
		knownTables?.add(table.name);
	}
}

function identifier(name: unknown): string {
	if (typeof name !== "string") throw new Error("Invalid SQLite identifier");
	return `"${name.replaceAll('"', '""')}"`;
}

function replayChangeset(db: DatabaseSync, changeset: Uint8Array, knownTables: ReadonlySet<string>): boolean {
	let missing = false;
	let constraint = false;
	const applied = db.applyChangeset(changeset, {
		filter(name) {
			if (!knownTables.has(name)) missing = true;
			return !missing;
		},
		onConflict(code) {
			constraint = "SQLITE_CHANGESET_CONSTRAINT" in constants && code === constants.SQLITE_CHANGESET_CONSTRAINT;
			return constants.SQLITE_CHANGESET_ABORT;
		},
	});
	if (missing) return false;
	if (applied || !constraint) return applied;

	// Older SQLite versions check UNIQUE before both sides of a swap have moved.
	const names = new Set<string>();
	db.applyChangeset(changeset, {
		filter(name) {
			names.add(name);
			return false;
		},
	});
	const tables = [];
	db.exec("SAVEPOINT replay");
	for (const name of names) {
		if (!knownTables.has(name)) return false;
		if (!db.prepare("SELECT 1 FROM pragma_index_list(?) WHERE [unique] AND origin <> 'pk'").get(name)) continue;
		const columns = db.prepare("SELECT name, pk FROM pragma_table_info(?) ORDER BY cid").all(name);
		const keys = columns.filter((column) => Number(column.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk));
		const fields = columns.map((column) => identifier(column.name)).join(", ");
		const primaryKey = keys.map((column) => identifier(column.name)).join(", ");
		const table = identifier(name);
		const original = identifier(randomUUID());
		db.exec(`ALTER TABLE ${table} RENAME TO ${original}`);
		db.exec(`CREATE TABLE ${table} (${fields}, PRIMARY KEY (${primaryKey}))`);
		tables.push({ table, fields, original });
	}
	if (!tables.length) return false;
	const session = db.createSession();
	let rows: Uint8Array;
	try {
		for (const { table, fields, original } of tables)
			db.exec(`INSERT INTO ${table} SELECT ${fields} FROM ${original}`);
		if (!db.applyChangeset(changeset)) return false;
		rows = session.changeset();
	} finally {
		session.close();
	}
	db.exec("ROLLBACK TO replay; RELEASE replay");
	for (const { table } of tables) db.exec(`DELETE FROM ${table}`);
	return db.applyChangeset(rows);
}

function parseCommit(line: string, sequence: number, previous: string): JournalCommit {
	const record: unknown = JSON.parse(line);
	if (
		record === null ||
		typeof record !== "object" ||
		!("format" in record) ||
		record.format !== "tome-sqlite-jsonl-v1" ||
		!("sequence" in record) ||
		record.sequence !== sequence ||
		!("previous" in record) ||
		record.previous !== previous ||
		!("operations" in record) ||
		!Array.isArray(record.operations) ||
		!("hash" in record) ||
		typeof record.hash !== "string"
	) {
		throw new Error(`Invalid JSONL SQLite commit ${sequence}`);
	}
	const operations: Operation[] = record.operations.map((operation: unknown) => {
		if (operation !== null && typeof operation === "object") {
			if (
				"sql" in operation &&
				typeof operation.sql === "string" &&
				Object.keys(operation).length === 1 &&
				statementKind(operation.sql) === "schema"
			)
				return { sql: operation.sql };
			if (
				"changeset" in operation &&
				typeof operation.changeset === "string" &&
				Object.keys(operation).length === 1 &&
				Buffer.from(operation.changeset, "base64").toString("base64") === operation.changeset
			)
				return { changeset: operation.changeset };
		}
		throw new Error(`Invalid operation in JSONL SQLite commit ${sequence}`);
	});
	const commit: JournalCommit = { format: record.format, sequence, previous, operations };
	if (digest(commit) !== record.hash || Object.keys(record).length !== 5)
		throw new Error(`JSONL SQLite checksum mismatch at commit ${sequence}`);
	return commit;
}

function syncDirectory(path: string): void {
	const fd = openSync(path, "r");
	try {
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}

function journalPath(path: string, links = 0): { readonly canonical: string; readonly createdDirs: readonly string[] } {
	if (links > 40) throw new Error("Too many JSONL journal symlinks");
	const target = resolve(path);
	const createdDirs: string[] = [];
	const parent = dirname(target);
	const missing: string[] = [];
	for (let dir = parent; ; dir = dirname(dir)) {
		try {
			lstatSync(dir);
			break;
		} catch (error) {
			if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
			missing.push(dir);
			if (dirname(dir) === dir) break;
		}
	}
	mkdirSync(parent, { recursive: true });
	for (const dir of missing) {
		createdDirs.push(realpathSync(dir));
	}
	const canonical = join(realpathSync(parent), basename(target));
	let stat: Stats;
	try {
		stat = lstatSync(canonical);
	} catch (error) {
		if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
		return { canonical, createdDirs };
	}
	if (stat.isSymbolicLink()) {
		const resolved = journalPath(resolve(dirname(canonical), readlinkSync(canonical)), links + 1);
		return { canonical: resolved.canonical, createdDirs: [...createdDirs, ...resolved.createdDirs] };
	}
	if (stat.nlink !== 1) throw new Error("JSONL SQLite journal must not have hard links");
	return { canonical, createdDirs };
}

/** Single writer. JSONL is authoritative; SQLite main is always :memory:. */
export class NodeJsonlDatabase implements SqliteDatabase {
	readonly persistent = true;
	readonly #queue = new OperationQueue();
	readonly #scope = new AsyncLocalStorage<{ active: boolean }>();
	readonly #native: DatabaseSync;
	readonly #lock: DatabaseSync;
	readonly #fd: number;
	#sequence = 0;
	#previous = "";
	#closed = false;
	#failure: unknown;

	private constructor(native: DatabaseSync, lock: DatabaseSync, fd: number) {
		this.#native = native;
		this.#lock = lock;
		this.#fd = fd;
	}

	static async open(path: string): Promise<NodeJsonlDatabase> {
		const { canonical, createdDirs } = journalPath(path);
		const lock = new DatabaseSync(`${canonical}.lock.sqlite`, { timeout: 0 });
		let fd: number | undefined;
		let native: DatabaseSync | undefined;
		try {
			// Never unlink this inode. SQLite's OS lock releases on close or process death.
			lock.exec("BEGIN EXCLUSIVE");
			fd = openSync(canonical, "a+", 0o600);
			// Changesets contain cascade effects already. Replay actual rows without repeating FK actions.
			native = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
			const db = new NodeJsonlDatabase(native, lock, fd);
			const bytes = readFileSync(fd);
			const knownTables = new Set<string>();
			const end = bytes.lastIndexOf(10) + 1;
			let start = 0;
			while (start < end) {
				const next = bytes.indexOf(10, start);
				const commit = parseCommit(bytes.subarray(start, next).toString("utf8"), db.#sequence + 1, db.#previous);
				native.exec("BEGIN");
				try {
					for (const op of commit.operations) {
						if ("sql" in op) {
							native.exec(op.sql);
							validateTables(native, knownTables);
						} else if (!replayChangeset(native, Buffer.from(op.changeset, "base64"), knownTables))
							throw new Error("JSONL SQLite changeset conflict");
					}
					native.exec("COMMIT");
				} catch (error) {
					native.exec("ROLLBACK");
					throw error;
				}
				db.#sequence++;
				db.#previous = digest(commit);
				start = next + 1;
			}
			if (native.prepare("PRAGMA foreign_key_check").get())
				throw new Error("JSONL SQLite foreign key violation after replay");
			native.exec("PRAGMA foreign_keys = ON");
			if (end !== bytes.length) truncateSync(canonical, end);
			fsyncSync(fd);
			// Windows Node file descriptors can flush the journal but cannot open directories for fsync.
			if (process.platform !== "win32") {
				const dirs = new Set<string>([dirname(canonical), ...createdDirs]);
				for (const dir of createdDirs) {
					const parent = dirname(dir);
					if (parent !== dir) dirs.add(parent);
				}
				for (const dir of dirs) syncDirectory(dir);
			}
			return db;
		} catch (error) {
			native?.close();
			if (fd !== undefined) closeSync(fd);
			lock.close();
			throw error;
		}
	}

	#check(): void {
		if (this.#closed) throw new Error("JSONL SQLite database is closed");
		if (this.#failure !== undefined)
			throw new Error("JSONL SQLite commit failed; close and reopen before retrying", { cause: this.#failure });
	}

	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T> {
		if (this.#scope.getStore()?.active)
			return Promise.reject(new Error("Nested JSONL SQLite operations must use the transaction executor"));
		return this.#queue.runAsync(() => {
			const scope = { active: true };
			return this.#scope.run(scope, async () => {
				try {
					this.#check();
					const db = this.#native;
					const operations: Operation[] = [];
					let session: Session | undefined;
					let active = true;
					let schemaFailure: unknown;
					const flush = () => {
						if (!session) throw new Error("JSONL SQLite session is closed");
						const changes = session.changeset();
						session.close();
						session = undefined;
						if (changes.length) operations.push({ changeset: Buffer.from(changes).toString("base64") });
					};
					const checkScope = () => {
						if (!active || !db.isTransaction)
							throw new Error("JSONL SQLite transaction handle is no longer active");
					};
					const prepared = (sql: string) => {
						checkScope();
						if (statementKind(sql) !== "data") throw new Error("Use exec for JSONL SQLite schema changes");
						return db.prepare(sql);
					};
					const commitNative = () => {
						try {
							db.exec("COMMIT");
						} catch (error) {
							if (!db.isTransaction) this.#failure = error;
							throw error;
						}
					};
					const tx: SqliteExecutor = {
						exec: async (sql) => {
							checkScope();
							if (statementKind(sql) === "data") {
								db.prepare(sql).run();
								return;
							}
							flush();
							const before = db.prepare("PRAGMA schema_version").get()?.schema_version;
							try {
								db.exec(sql);
								validateTables(db);
								if (db.prepare("PRAGMA schema_version").get()?.schema_version !== before)
									operations.push({ sql });
							} catch (error) {
								schemaFailure = error;
								throw error;
							} finally {
								session = db.createSession();
							}
						},
						run: async (sql, ...params) => {
							prepared(sql).run(...params);
						},
						runCounted: async (sql, ...params) => Number(prepared(sql).run(...params).changes),
						get: async <R extends object>(sql: string, ...params: SqliteValue[]) =>
							prepared(sql).get(...params) as R | undefined,
						all: async <R extends object>(sql: string, ...params: SqliteValue[]) =>
							prepared(sql).all(...params) as R[],
					};
					db.exec("BEGIN");
					try {
						session = db.createSession();
						const result = await callback(tx);
						checkScope();
						active = false;
						if (schemaFailure !== undefined) throw schemaFailure;
						flush();
						if (operations.length) {
							const commit: JournalCommit = {
								format: "tome-sqlite-jsonl-v1",
								sequence: this.#sequence + 1,
								previous: this.#previous,
								operations,
							};
							const hash = digest(commit);
							const data = Buffer.from(`${JSON.stringify({ ...commit, hash })}\n`);
							// SQLite can reject COMMIT (for example, deferred foreign keys). Nothing durable exists yet.
							commitNative();
							try {
								for (let offset = 0; offset < data.length; ) {
									const written = writeSync(this.#fd, data, offset);
									if (written === 0) throw new Error("JSONL SQLite journal write made no progress");
									offset += written;
								}
								fsyncSync(this.#fd);
							} catch (error) {
								this.#failure = error;
								throw error;
							}
							this.#sequence++;
							this.#previous = hash;
						} else commitNative();
						return result;
					} catch (error) {
						active = false;
						const errors = [error];
						try {
							session?.close();
						} catch (closeError) {
							this.#failure = closeError;
							errors.push(closeError);
						}
						if (db.isTransaction) {
							try {
								db.exec("ROLLBACK");
							} catch (rollback) {
								this.#failure = rollback;
								errors.push(rollback);
							}
						}
						if (errors.length > 1)
							throw new AggregateError(errors, "JSONL SQLite transaction and cleanup failed");
						throw error;
					}
				} finally {
					scope.active = false;
				}
			});
		});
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
		return this.transaction((tx) => tx.get<T>(sql, ...params));
	}
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
		return this.transaction((tx) => tx.all<T>(sql, ...params));
	}
	close(): Promise<void> {
		if (this.#scope.getStore()?.active)
			return Promise.reject(new Error("Cannot close JSONL SQLite inside a transaction"));
		return this.#queue.run(() => {
			if (this.#closed) return;
			this.#closed = true;
			try {
				this.#native.close();
			} finally {
				try {
					closeSync(this.#fd);
				} finally {
					this.#lock.close();
				}
			}
		});
	}
}

export function openNodeJsonlDatabase(path: string): Promise<NodeJsonlDatabase> {
	return NodeJsonlDatabase.open(path);
}
