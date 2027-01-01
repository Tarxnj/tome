import type {
	ConversationReadStore,
	ConversationStore,
	DocumentIdentity,
	DocumentQuery,
	StoredDocument,
} from "@tome/agent";
import { compareRecordKeys } from "@tome/core/engine";
import { copyJson, type JsonValue } from "@tome/kit/json";
import type { Static, TSchema } from "typebox";
import { Compile } from "typebox/compile";
import { tableQuery, type TableQuery } from "./query.ts";

export {
	createQueryProjection,
	type TableQuery,
	type TableCondition,
	type TablePage,
	type TablePageOptions,
	type TablePageCursor,
	type QueryProjection,
	type QueryProjectionOptions,
	type QueryScalar,
} from "./query.ts";

type ReadStore = Pick<ConversationReadStore, "documents">;
type WriteStore = Pick<ConversationStore, "documents">;
/** A keyed row and the store sequence associated with its value. */
export type TableRow<T> = { readonly key: string; readonly sequence: number; readonly value: T };
/** Read and update rows of a single schema through an application transaction. */
export interface Table<T> {
	readonly name: string;
	get(store: ReadStore, key: string): Promise<T | undefined>;
	list(store: ReadStore): Promise<readonly TableRow<T>[]>;
	/** Build a relational plan. Execute it inside an authorized store snapshot. */
	query(): TableQuery<T>;
	put(store: WriteStore, key: string, value: T): Promise<void>;
	delete(store: WriteStore, key: string): Promise<boolean>;
}

function documents<T>(store: { readonly documents?: T }): T {
	if (store.documents === undefined) throw new Error("Application tables require a store with document storage");
	return store.documents;
}

/** Typed JSON rows. Pass tx.store to share a commit with other tables, conversations and task admissions. */
export function defineTable<Schema extends TSchema>(name: string, schema: Schema): Table<Static<Schema>> {
	if (!name || name !== name.trim() || name.includes("\0") || !name.isWellFormed())
		throw new TypeError("A table needs a non-empty Unicode name without NUL or surrounding whitespace.");
	const query = {
		scope: { kind: "session", sessionId: "tome.tables" },
		name: `tome.table.${name}`,
	} satisfies DocumentQuery;
	const validate = Compile(schema);
	const parse = (value: unknown): JsonValue & Static<Schema> => {
		const json = copyJson(value);
		if (!validate.Check(json)) throw new TypeError(`Invalid row for table ${name}`);
		return json;
	};
	const identity = (key: string): DocumentIdentity => {
		if (typeof key !== "string" || !key.length || key.includes("\0") || !key.isWellFormed())
			throw new TypeError("A table row needs a non-empty string key");
		return { ...query, key };
	};
	const rowFor = (row: StoredDocument) => ({ key: row.identity.key, sequence: row.sequence, value: parse(row.value) });
	const table: Table<Static<Schema>> = {
		name,
		query: () => base,
		async get(store, key) {
			const row = await documents(store).snapshot(identity(key));
			return row && !row.retired ? parse(row.value) : undefined;
		},
		async list(store) {
			const rows = await documents(store).scan(query);
			return rows.map(rowFor).sort((a, b) => compareRecordKeys(a.key, b.key));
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
			return documents(store).mutate(identity(key), (row) =>
				!row || row.retired
					? { result: false }
					: { document: { ...row, value: null, retired: true }, result: true },
			);
		},
	};
	const base = tableQuery(table, async (store, selection) => {
		const reader = documents(store);
		if (reader.selectionVersion !== 2 && (selection.thenBy || selection.filters.some((filter) => filter.op))) return;
		const { keys, filters, order, limit, after } = selection;
		const rows =
			keys || filters.length || order
				? await reader.selectPage?.({ ...query, ...selection })
				: await reader.scanPage?.({ ...query, limit, ...(after && { after: after.key }) });
		return rows?.map(rowFor);
	});
	return Object.freeze(table);
}
