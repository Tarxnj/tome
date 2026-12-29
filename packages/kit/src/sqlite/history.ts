import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { copyJson, parseJson, stringifyJson } from "../json.ts";
import { BOUND_LIMIT, type SqliteExecutor } from "./database.ts";
import { DocumentConflict, validateKey } from "./documents.ts";
import { validateSqliteSchemaPrefix } from "./schema-prefix.ts";

/** A restore addressed an absent or expired revision. */
export class RevisionUnavailable extends RangeError {
	constructor() {
		super("Revision is no longer retained.");
	}
}

export type Revision = { revision: number; at: number; restored: number | null };
export interface History<T> {
	/** Run once as part of the application's schema migration. */
	readonly schema: string;
	read(sql: SqliteExecutor, id: string, revision?: number): Promise<(Revision & { value: T }) | undefined>;
	list(sql: SqliteExecutor, id: string, page?: { before?: number; limit?: number }): Promise<Revision[]>;
	append(sql: SqliteExecutor, id: string, expected: number, value: T): Promise<number>;
	restore(sql: SqliteExecutor, id: string, expected: number, from: number): Promise<number>;
}

function positive(n: number) {
	if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Expected a positive revision or count.");
	return n;
}

/** A bounded, append-only history per id. Include the writes in the caller's transaction. */
export function defineHistory<S extends TSchema>(
	name: string,
	valueSchema: S,
	{ retain }: { retain: number },
): History<Static<S>> {
	validateSqliteSchemaPrefix(name);
	const table = `"${name}"`;
	const schema = `CREATE TABLE IF NOT EXISTS ${table}(
 id TEXT NOT NULL, revision INTEGER NOT NULL, at INTEGER NOT NULL,
 restored INTEGER, body TEXT NOT NULL, PRIMARY KEY(id,revision)
 ) STRICT, WITHOUT ROWID;
 CREATE TRIGGER IF NOT EXISTS "${name}_retain" AFTER INSERT ON ${table}
 BEGIN DELETE FROM ${table} WHERE id=NEW.id AND revision<=NEW.revision-${positive(retain)}; END;`;
	function checked(value: unknown) {
		if (!Check(valueSchema, value)) throw new TypeError("Invalid history value.");
		return value;
	}
	async function read(sql: SqliteExecutor, id: string, revision?: number) {
		validateKey(id);
		const row = await sql.get<Revision & { body: string }>(
			`SELECT revision,at,restored,body FROM ${table} WHERE id=? ${revision === undefined ? "ORDER BY revision DESC LIMIT 1" : "AND revision=?"}`,
			id,
			...(revision === undefined ? [] : [positive(revision)]),
		);
		if (!row) return undefined;
		const { body, ...meta } = row;
		return { ...meta, value: checked(parseJson(body)) };
	}
	async function append(
		sql: SqliteExecutor,
		id: string,
		expected: number,
		value: Static<S>,
		restored: number | null = null,
	) {
		validateKey(id);
		const revision = positive(expected + 1);
		const count = await sql.runCounted(
			`INSERT INTO ${table} SELECT ?,?,?,?,? WHERE COALESCE((SELECT MAX(revision) FROM ${table} WHERE id=?),0)=?`,
			id,
			revision,
			Date.now(),
			restored,
			stringifyJson(checked(copyJson(value))),
			id,
			expected,
		);
		if (!count) throw new DocumentConflict(id);
		return revision;
	}
	return {
		schema,
		read,
		append,
		async list(sql, id, { before, limit = 50 } = {}) {
			validateKey(id);
			return sql.all<Revision>(
				`SELECT revision,at,restored FROM ${table} WHERE id=? AND revision<=? ORDER BY revision DESC ${BOUND_LIMIT}`,
				id,
				before === undefined ? Number.MAX_SAFE_INTEGER : positive(before) - 1,
				positive(limit),
			);
		},
		async restore(sql, id, expected, from) {
			const prior = await read(sql, id, positive(from));
			if (!prior) throw new RevisionUnavailable();
			return append(sql, id, expected, prior.value, from);
		},
	};
}
