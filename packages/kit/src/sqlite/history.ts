import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { copyJson, parseJson, stringifyJson } from "../json.ts";
import { applyDelta, diffJson } from "../state/delta.ts";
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

// Each patch transforms the next newer body into this one. Pruning can always
// delete old rows without rewriting the retained revisions. "!" cannot start JSON.
const interval = 8;
const marker = "!";

/** A bounded, append-only history per id. Include the writes in the caller's transaction. */
export function defineHistory<S extends TSchema>(
	name: string,
	valueSchema: S,
	{ retain, compact = false }: { retain: number; compact?: boolean },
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
		if (!body.startsWith(marker)) return { ...meta, value: checked(parseJson(body)) };
		const patches = [];
		let base = body;
		while (base.startsWith(marker)) {
			const next = meta.revision + patches.length + 1;
			if (patches.length >= interval - 1) throw new RevisionUnavailable();
			patches.push(parseJson(base.slice(1)));
			const anchor = await sql.get<{ body: string }>(
				`SELECT body FROM ${table} WHERE id=? AND revision=?`,
				id,
				next,
			);
			if (!anchor) throw new RevisionUnavailable();
			base = anchor.body;
		}
		for (const patch of patches.reverse()) {
			const result = applyDelta(base, patch);
			if (typeof result !== "string") throw new RevisionUnavailable();
			base = result;
		}
		return { ...meta, value: checked(parseJson(base)) };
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
		const body = stringifyJson(checked(copyJson(value)));
		const count = await sql.runCounted(
			`INSERT INTO ${table} SELECT ?,?,?,?,? WHERE COALESCE((SELECT MAX(revision) FROM ${table} WHERE id=?),0)=?`,
			id,
			revision,
			Date.now(),
			restored,
			body,
			id,
			expected,
		);
		if (!count) throw new DocumentConflict(id);
		if (compact && retain > 1 && expected % interval && body.length >= 4096) {
			const prior = await sql.get<{ body: string }>(
				`SELECT body FROM ${table} WHERE id=? AND revision=?`,
				id,
				expected,
			);
			if (prior && prior.body.length >= 4096) {
				const budget = prior.body.length / 2;
				const edits = diffJson(body, prior.body, { text: true });
				// A full replacement or a large insertion already exceeds the budget before JSON escaping.
				if (edits.some((edit) => edit[0] !== "splice" || edit[4].length >= budget)) return revision;
				const patch = marker + stringifyJson(edits);
				if (patch.length < budget)
					await sql.run(`UPDATE ${table} SET body=? WHERE id=? AND revision=?`, patch, id, expected);
			}
		}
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
