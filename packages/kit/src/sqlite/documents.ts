import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { copyJson, parseJson, stringifyJson } from "../json.ts";
import type { SnapshotSource } from "../state/index.ts";
import type { SqliteExecutor } from "./database.ts";
import type { ObservedSqliteDatabase } from "./observation.ts";

export type DocumentSnapshot<T> =
	| { readonly revision: number; readonly present: false }
	| { readonly revision: number; readonly present: true; readonly value: T };
export type DocumentEdit<T> = { readonly key: string; readonly expected: number } & (
	| { readonly kind: "set"; readonly value: T }
	| { readonly kind: "delete" }
);

export interface Documents<T> {
	read(key: string): Promise<DocumentSnapshot<T>>;
	source(key: string): SnapshotSource<DocumentSnapshot<T>>;
	/** The entire batch succeeds or fails. Use revision zero only for a key that has never existed. */
	commit(edits: readonly DocumentEdit<T>[]): Promise<void>;
}

export class DocumentConflict extends Error {
	readonly key: string;
	constructor(key: string) {
		super("Document revision changed. Read the latest version before saving.");
		this.key = key;
	}
}

export function validateKey(key: string) {
	if (!key.trim() || key.includes("\0") || !key.isWellFormed()) throw new TypeError("Invalid document key or scope.");
}

export async function initializeDocuments(db: ObservedSqliteDatabase) {
	if (!db.readOnly)
		await db.exec(`CREATE TABLE IF NOT EXISTS tome_spine_documents (
 scope TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT,
 PRIMARY KEY(scope,id)
 ) STRICT`);
}

/** Open an application-owned collection. The application authorizes access before sharing this handle. */
export async function openDocuments<S extends TSchema>(
	db: ObservedSqliteDatabase,
	scope: string,
	schema: S,
): Promise<Documents<Static<S>>> {
	validateKey(scope);
	await initializeDocuments(db);
	function checked(value: unknown) {
		if (!Check(schema, value)) throw new TypeError("Invalid document.");
		return value;
	}
	function reader(key: string) {
		validateKey(key);
		return async (sql: SqliteExecutor): Promise<DocumentSnapshot<Static<S>>> => {
			const row = await sql.get<{ revision: number; body: string | null }>(
				"SELECT revision,body FROM tome_spine_documents WHERE scope=? AND id=?",
				scope,
				key,
			);
			if (row?.body == null) return { revision: row?.revision ?? 0, present: false };
			return { revision: row.revision, present: true, value: checked(parseJson(row.body)) };
		};
	}
	return {
		read: (key) => db.readTransaction(reader(key)),
		source: (key) => db.source(reader(key)),
		async commit(edits) {
			if (!edits.length) throw new RangeError("Expected a document edit.");
			const keys = new Set<string>();
			const changes = edits.map((edit) => {
				const { key, expected } = edit;
				validateKey(key);
				if (keys.has(key)) throw new TypeError("Duplicate document edit.");
				keys.add(key);
				if (!Number.isSafeInteger(expected) || expected < 0 || expected === Number.MAX_SAFE_INTEGER)
					throw new RangeError("Invalid document revision.");
				if (edit.kind !== "set" && edit.kind !== "delete") throw new TypeError("Invalid document edit.");
				const body = edit.kind === "delete" ? null : stringifyJson(checked(copyJson(edit.value)));
				return { key, expected, body };
			});
			await db.transaction(async (sql) => {
				for (const { key, expected, body } of changes) {
					const count =
						expected === 0
							? await sql.runCounted(
									"INSERT INTO tome_spine_documents VALUES (?,?,1,?) ON CONFLICT(scope,id) DO NOTHING",
									scope,
									key,
									body,
								)
							: await sql.runCounted(
									"UPDATE tome_spine_documents SET body=?,revision=revision+1 WHERE scope=? AND id=? AND revision=?",
									body,
									scope,
									key,
									expected,
								);
					if (!count) throw new DocumentConflict(key);
				}
			});
		},
	};
}
