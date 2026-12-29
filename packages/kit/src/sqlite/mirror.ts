import type { Static, TSchema } from "typebox";
import { cloneJson, jsonEqual, parseJson, stringifyJson } from "../json.ts";
import { raceWithAbort } from "../platform.ts";
import { foldBatch, restoreFrame, type ReplicaSchema } from "../state/batch.ts";
import type { ObservationSnapshot, ObservationCursor } from "../state/index.ts";
import { validateFeedName } from "./change-feed.ts";
import type { SqliteDatabase, SqliteExecutor } from "./database.ts";

export interface MirrorOptions<Value extends TSchema, Change extends TSchema> extends ReplicaSchema<Value, Change> {
	/** A private, stable name per user and projection. */
	readonly name: string;
	/** Check the local grant before reading and again in the transaction that commits a pull. */
	authorize?(sql: SqliteExecutor, action: "read" | "pull" | "clear"): Promise<boolean>;
	/** Update related rows in the same transaction. Clear them when next is undefined. */
	materialize?(sql: SqliteExecutor, next: ObservationSnapshot<Static<Value>> | undefined): Promise<void>;
}
export interface Mirror<T> {
	read(): Promise<ObservationSnapshot<T> | undefined>;
	/** Request a batch from the authenticated origin, with no local transaction open. */
	pull(
		read: (after: ObservationCursor | undefined, signal?: AbortSignal) => Promise<unknown>,
		signal?: AbortSignal,
	): Promise<ObservationSnapshot<T>>;
	/** Erase the saved frame and invalidate outstanding pulls, even on an empty mirror. */
	clear(): Promise<void>;
}

/** Keep one authorized projection in SQLite. The first snapshot pins its source until clear. */
export async function openMirror<Value extends TSchema, Change extends TSchema>(
	db: SqliteDatabase,
	options: MirrorOptions<Value, Change>,
): Promise<Mirror<Static<Value>>> {
	const { name } = options;
	validateFeedName(name);
	if (!db.readOnly)
		await db.transaction(async (sql) => {
			await sql.exec(
				"CREATE TABLE IF NOT EXISTS tome_mirrors (name TEXT PRIMARY KEY, stamp TEXT NOT NULL, frame TEXT) STRICT",
			);
			await sql.run(
				"INSERT INTO tome_mirrors(name,stamp) VALUES(?,?) ON CONFLICT(name) DO NOTHING",
				name,
				crypto.randomUUID(),
			);
		});
	const readTransaction = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
	async function grant(sql: SqliteExecutor, action: "read" | "pull" | "clear") {
		if (db.readOnly && action !== "read") throw new Error("Cannot change a read-only mirror");
		if (options.authorize && (await options.authorize(sql, action)) !== true) throw new Error("Mirror access denied");
	}
	async function save(sql: SqliteExecutor, next: ObservationSnapshot<Static<Value>> | undefined) {
		const written = await sql.runCounted(
			"UPDATE tome_mirrors SET stamp=?, frame=? WHERE name=?",
			crypto.randomUUID(),
			next ? stringifyJson(next) : null,
			name,
		);
		if (written !== 1) throw new Error("Mirror update failed");
		await options.materialize?.(sql, next && cloneJson(next));
	}
	function load(action: "read" | "pull") {
		return readTransaction(async (sql) => {
			await grant(sql, action);
			const row = await sql.get<{ stamp: string; frame: string | null }>(
				"SELECT stamp, frame FROM tome_mirrors WHERE name=?",
				name,
			);
			if (!row) throw new Error("Missing mirror");
			const prior = row.frame === null ? undefined : restoreFrame(options.value, parseJson(row.frame));
			if (row.frame !== null && !prior) throw new Error("Invalid stored mirror snapshot");
			return { stamp: row.stamp, prior };
		});
	}
	return {
		async read() {
			return (await load("read")).prior;
		},
		async pull(read, signal) {
			signal?.throwIfAborted();
			const { stamp, prior } = await load("pull");
			signal?.throwIfAborted();
			const batch = await raceWithAbort(read(prior && { ...prior.cursor }, signal), signal);
			signal?.throwIfAborted();
			const { next } = foldBatch(options, prior, batch);
			const unchanged = prior?.cursor.revision === next.cursor.revision;
			if (
				prior &&
				(prior.cursor.source !== next.cursor.source ||
					prior.cursor.revision > next.cursor.revision ||
					(unchanged && !jsonEqual(prior.value, next.value)))
			)
				throw new Error("Mirror snapshot conflicts with the stored cursor");
			return db.transaction(async (sql) => {
				await grant(sql, "pull");
				const current = await sql.get<{ stamp: string }>("SELECT stamp FROM tome_mirrors WHERE name=?", name);
				if (current?.stamp !== stamp) throw new Error("Mirror changed during pull");
				signal?.throwIfAborted();
				if (!unchanged) {
					await save(sql, next);
					signal?.throwIfAborted();
				}
				return next;
			});
		},
		async clear() {
			await db.transaction(async (sql) => {
				await grant(sql, "clear");
				await save(sql, undefined);
			});
		},
	};
}
