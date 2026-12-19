import type {
	ConversationReadStore,
	ConversationStore,
	DocumentBody,
	DocumentIdentity,
	StoredDocument,
} from "@tome/agent";
import { copyJson, type JsonValue } from "@tome/core/json";
import type { Static, TSchema } from "typebox";
import { Compile } from "typebox/compile";

type ReadStore = Pick<ConversationReadStore, "documents">;
type WriteStore = Pick<ConversationStore, "documents">;
/** A keyed row and the store sequence associated with its value. */
export type TableRow<T> = { readonly key: string; readonly sequence: number; readonly value: T };
/** Read and update rows of a single schema through an application transaction. */
export interface Table<T> {
	readonly name: string;
	get(store: ReadStore, key: string): Promise<T | undefined>;
	list(store: ReadStore): Promise<readonly TableRow<T>[]>;
	put(store: WriteStore, key: string, value: T): Promise<void>;
	delete(store: WriteStore, key: string): Promise<boolean>;
}

function documents<T>(store: { readonly documents?: T }): T {
	if (store.documents === undefined) throw new Error("Application tables require a store with document storage");
	return store.documents;
}

/** Typed JSON rows. Pass tx.store to share a commit with other tables, conversations and task admissions. */
export function defineTable<Schema extends TSchema>(name: string, schema: Schema): Table<Static<Schema>> {
	if (!name.trim() || name !== name.trim())
		throw new TypeError("A table needs a non-empty name without surrounding whitespace");
	const query = { scope: { kind: "session", sessionId: "tome.tables" }, name: `tome.table.${name}` } as const;
	const validate = Compile(schema);
	const parse = (value: unknown): JsonValue & Static<Schema> => {
		const json = copyJson(value);
		if (!validate.Check(json)) throw new TypeError(`Invalid row for table ${name}`);
		return json;
	};
	const identity = (key: string): DocumentIdentity => {
		if (typeof key !== "string" || !key.length) throw new TypeError("A table row needs a non-empty string key");
		return { ...query, key };
	};
	return Object.freeze<Table<Static<Schema>>>({
		name,
		async get(store, key) {
			const row = await documents(store).snapshot(identity(key));
			return row && !row.retired ? parse(row.value) : undefined;
		},
		async list(store) {
			const rows = await documents(store).scan(query);
			return rows
				.map((row) => ({ key: row.identity.key, sequence: row.sequence, value: parse(row.value) }))
				.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
		},
		async put(store, key, value) {
			const stored = parse(value);
			await documents(store).mutate(identity(key), (previous) => ({
				document: {
					incarnation: (previous?.incarnation ?? 0) + (!previous || previous.retired ? 1 : 0),
					version: 1,
					history: "latest",
					forkPolicy: "initial",
					retired: false,
					value: stored,
				},
				result: undefined,
			}));
		},
		async delete(store, key) {
			return documents(store).mutate(
				identity(key),
				(row: StoredDocument | undefined): { document?: DocumentBody; result: boolean } =>
					!row || row.retired
						? { result: false }
						: { document: { ...row, value: null, retired: true }, result: true },
			);
		},
	});
}
