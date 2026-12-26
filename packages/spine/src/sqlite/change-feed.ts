import { copyJson, parseJson, type JsonValue } from "../json.ts";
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

/** A named, bounded feed for one projection and one access scope. The caller owns the database. */
export async function openChangeFeed<T, Change>(
	db: SqliteDatabase,
	options: { readonly name: string; readonly retain?: number; readonly snapshot: (sql: SqliteExecutor) => Promise<T> },
): Promise<ChangeFeed<T, Change>> {
	const { name, retain = 256, snapshot } = options;
	if (!name.trim() || name.includes("\0") || !name.isWellFormed()) throw new TypeError("Invalid feed name.");
	if (!Number.isSafeInteger(retain) || retain < 1) throw new RangeError("Expected a positive retention count");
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
	return {
		write: (mutate) =>
			db.transaction(async (sql) => {
				const payload = JSON.stringify(copyJson(await mutate(sql)));
				const row = await sql.get<ObservationCursor & { floor: number }>(
					`UPDATE tome_feeds SET revision = revision + 1, floor = max(floor, revision + 1 - ?)
				 WHERE name = ? RETURNING source, revision, floor`,
					retain,
					name,
				);
				const cursor = parseObservationCursor(row);
				await sql.run("INSERT INTO tome_feed_changes VALUES (?, ?, ?)", cursor.source, cursor.revision, payload);
				if (row?.floor)
					await sql.run(
						"DELETE FROM tome_feed_changes WHERE source = ? AND revision <= ?",
						cursor.source,
						row.floor,
					);
				return cursor;
			}),
		async read(after) {
			const resume = after === undefined ? undefined : parseObservationCursor(after);
			return readTransaction<ChangeBatch<T>>(async (sql) => {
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
