import { parseJson, stringifyJson, type JsonValue } from "../json.ts";
import { parseObservationCursor, type ObservationCursor, type ObservationPosition } from "../state/cursor.ts";
import type { SqliteDatabase, SqliteExecutor } from "./database.ts";

export type ChangeBatch<T> = ObservationPosition &
	(
		| { readonly kind: "snapshot"; readonly value: T }
		| { readonly kind: "delta"; readonly base: number; readonly changes: readonly JsonValue[] }
	);

export interface ChangeFeed<T, Change> {
	/** Commit one change alongside its domain write. Use only the supplied transaction. */
	write(mutate: (sql: SqliteExecutor) => Promise<Change>): Promise<ObservationCursor>;
	/** Authorize the whole feed before reading it, including when resuming a cursor. */
	read(after?: ObservationCursor): Promise<ChangeBatch<T>>;
}

export interface TransactionalChangeFeed<T, Change> extends ChangeFeed<T, Change> {
	/** Join a transaction on the same database. Propagate errors to roll back the whole write. */
	writeIn(sql: SqliteExecutor, mutate: (sql: SqliteExecutor) => Promise<Change>): Promise<ObservationCursor>;
}

export function validateFeedName(name: string) {
	if (!name.trim() || name.includes("\0") || !name.isWellFormed()) throw new TypeError("Invalid feed name.");
}

/** A named, bounded feed for one projection and one access scope. The caller owns the database. */
export async function openChangeFeed<T, Change>(
	db: SqliteDatabase,
	options: {
		readonly name: string;
		readonly retain?: number;
		readonly snapshot: (sql: SqliteExecutor) => Promise<T>;
		/** Check the origin grant before the projection or any delta is read and before each domain write. */
		authorize?(sql: SqliteExecutor, action: "read" | "write"): Promise<boolean>;
	},
): Promise<TransactionalChangeFeed<T, Change>> {
	const { name, retain = 256, snapshot } = options;
	validateFeedName(name);
	if (!Number.isSafeInteger(retain) || retain < 1) throw new RangeError("Expected a positive retention count");
	if (!db.readOnly)
		await db.transaction(async (sql) => {
			await sql.exec(`CREATE TABLE IF NOT EXISTS tome_feeds (
			name TEXT PRIMARY KEY, source TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL, floor INTEGER NOT NULL
		) STRICT`);
			await sql.exec(`CREATE TABLE IF NOT EXISTS tome_feed_changes (
			source TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (source, revision)
		) STRICT`);
			await sql.run(
				"INSERT INTO tome_feeds VALUES (?, ?, 0, 0) ON CONFLICT(name) DO NOTHING",
				name,
				crypto.randomUUID(),
			);
		});
	const readTransaction = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
	async function grant(sql: SqliteExecutor, action: "read" | "write") {
		if (db.readOnly && action === "write") throw new Error("Cannot write a read-only change feed");
		if (options.authorize && (await options.authorize(sql, action)) !== true)
			throw new Error("Change feed access denied");
	}
	async function writeIn(sql: SqliteExecutor, mutate: (sql: SqliteExecutor) => Promise<Change>) {
		await grant(sql, "write");
		const payload = stringifyJson(await mutate(sql));
		const row = await sql.get<ObservationCursor & { floor: number }>(
			`UPDATE tome_feeds SET revision = revision + 1, floor = max(floor, revision + 1 - ?)
				 WHERE name = ? RETURNING source, revision, floor`,
			retain,
			name,
		);
		const cursor = parseObservationCursor(row);
		const written = await sql.runCounted(
			"INSERT INTO tome_feed_changes VALUES (?, ?, ?)",
			cursor.source,
			cursor.revision,
			payload,
		);
		if (written !== 1) throw new Error("Change feed insert failed");
		if (row?.floor)
			await sql.run("DELETE FROM tome_feed_changes WHERE source = ? AND revision <= ?", cursor.source, row.floor);
		return cursor;
	}
	return {
		writeIn,
		write: (mutate) => db.transaction((sql) => writeIn(sql, mutate)),
		async read(after) {
			const resume = after === undefined ? undefined : parseObservationCursor(after);
			return readTransaction<ChangeBatch<T>>(async (sql) => {
				await grant(sql, "read");
				const row = await sql.get<ObservationCursor & { floor: number }>(
					"SELECT source, revision, floor FROM tome_feeds WHERE name = ?",
					name,
				);
				if (!row) throw new Error("Missing change feed");
				const cursor = parseObservationCursor(row);
				const position = { cursor, retainedFrom: row.floor };
				if (
					resume?.source === cursor.source &&
					resume.revision >= row.floor &&
					resume.revision <= cursor.revision
				) {
					const rows = await sql.all<{ payload: string }>(
						"SELECT payload FROM tome_feed_changes WHERE source = ? AND revision > ? AND revision <= ? ORDER BY revision",
						cursor.source,
						resume.revision,
						cursor.revision,
					);
					if (rows.length === cursor.revision - resume.revision) {
						return {
							...position,
							kind: "delta",
							base: resume.revision,
							changes: rows.map((item) => parseJson(item.payload)),
						};
					}
				}
				return { ...position, kind: "snapshot", value: await snapshot(sql) };
			});
		},
	};
}
