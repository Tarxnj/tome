import { compareDocumentValues as compare } from "@tome/agent/store/records";
import type { ConversationReadStore, ConversationStore, DocumentSelection, DocumentScalar } from "@tome/agent";
import { compareRecordKeys } from "@tome/core/engine";
import { createSnapshotView, type ResourceView, type ResourceViewOptions } from "@tome/kit/client";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import { cloneJson, copyJson, isRecord, jsonEqual } from "@tome/kit/json";
import type { Table, TableRow } from "./index.ts";

/** Scalar values have a deterministic order. Use null for an absent sort field. */
export type QueryScalar = DocumentScalar;
type Direction = "asc" | "desc";
type ReadStore = Pick<ConversationReadStore, "documents">;
type SortField<T> = Extract<
	{ [K in keyof T]-?: Exclude<T[K], undefined> extends QueryScalar ? K : never }[keyof T],
	string
>;
type Selector<T, Value> = (row: TableRow<T>) => Value;
type OrderedCondition<Value> =
	| ([Value] extends [string | number] ? { readonly op: "lt" | "lte" | "gt" | "gte"; readonly value: Value } : never)
	| ([Value] extends [string]
			? { readonly op: "startsWith" | "endsWith" | "contains"; readonly value: string }
			: never);

/** Conditions capture their values when the query is constructed. Chained where calls use AND. */
export type TableCondition<Value> =
	| { readonly op: "eq" | "ne"; readonly value: Value }
	| { readonly op: "in" | "notIn"; readonly values: readonly Value[] }
	| { readonly op: "isNull" | "isNotNull" }
	| ([Value] extends [null | undefined] ? never : OrderedCondition<NonNullable<Value>>);

/** A keyset boundary. Reuse it only with the same filters, joins, projection and ordering. */
export type TablePageCursor = {
	readonly version: 1;
	readonly key: string;
	readonly values: readonly QueryScalar[];
	readonly directions: readonly Direction[];
};
export type TablePageOptions = {
	readonly limit: number;
	readonly after?: TablePageCursor;
	/** Reject a plan that materializes more rows. Defaults to 100,000 per relation. */
	readonly maxRows?: number;
};
export type TablePage<T> = { readonly items: readonly TableRow<T>[]; readonly next?: TablePageCursor };

/** An immutable plan. Join and select before ordering; both start a new ordering. */
export interface TableQuery<T> {
	readonly [rowsFor]: Load<T>;
	/** Named fields let stores filter the collection before decoding rows. */
	where<Field extends Extract<keyof T, string>>(
		field: Field,
		condition: NoInfer<TableCondition<T[Field]>>,
	): TableQuery<T>;
	where<Value extends string>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	where<Value extends number>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	where<Value>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	/** Null join keys never match. Duplicate keys produce one result per matching pair. */
	innerJoin<Right>(
		right: TableQuery<Right>,
		leftKey: Selector<T, string | null>,
	): TableQuery<{ left: T; right: Right }>;
	innerJoin<Right, Key extends QueryScalar>(
		right: TableQuery<Right>,
		leftKey: Selector<T, Key>,
		rightKey: Selector<Right, NoInfer<Key> | null>,
	): TableQuery<{ left: T; right: Right }>;
	leftJoin<Right>(
		right: TableQuery<Right>,
		leftKey: Selector<T, string | null>,
	): TableQuery<{ left: T; right: Right | null }>;
	leftJoin<Right, Key extends QueryScalar>(
		right: TableQuery<Right>,
		leftKey: Selector<T, Key>,
		rightKey: Selector<Right, NoInfer<Key> | null>,
	): TableQuery<{ left: T; right: Right | null }>;
	/** Preserve row identity while projecting its value. */
	select<Value>(project: Selector<T, Value>): TableQuery<Value>;
	/** Replace the ordering. The unique result key always breaks ties. */
	orderBy(select: Selector<T, QueryScalar> | SortField<T>, direction?: Direction): TableQuery<T>;
	thenBy(select: Selector<T, QueryScalar> | SortField<T>, direction?: Direction): TableQuery<T>;
	/** The caller supplies one authorized read transaction. Prefer createQueryProjection at a service boundary. */
	page(store: ReadStore, options: TablePageOptions): Promise<TablePage<T>>;
}

type Ordering<T> = { select: Selector<T, QueryScalar>; direction: Direction; field?: string };
type Execution = { store: ReadStore; maxRows: number };
type Selection = Omit<DocumentSelection, "name" | "scope">;
type LoadPage<T> = (store: ReadStore, selection: Selection) => Promise<readonly TableRow<T>[] | undefined>;
type Collection<T> = { read: LoadPage<T>; filters: DocumentSelection["filters"] };
type Load<T> = (execution: Execution, keys?: readonly string[]) => Promise<readonly TableRow<T>[]>;
const rowsFor = Symbol("Rows for a table query");

function bound(rows: number, maximum: number) {
	if (rows > maximum) throw new RangeError("Table query exceeded its materialized row limit");
}
function scalar(value: unknown): QueryScalar {
	if (value === null || typeof value === "boolean" || typeof value === "string") return value;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	throw new TypeError("A query sort or join key must be a finite JSON scalar");
}
function checkedDirection(direction: Direction): Direction {
	if (direction !== "asc" && direction !== "desc") throw new TypeError("Invalid query ordering");
	return direction;
}
function conditionTest(condition: Record<string, unknown>): (value: unknown) => boolean {
	const { op } = condition;
	switch (op) {
		case "eq":
		case "ne":
			if (!("value" in condition)) throw new TypeError("Expected a filter value");
			return (value) => jsonEqual(value, condition.value) === (op === "eq");
		case "in":
		case "notIn": {
			const { values } = condition;
			if (!Array.isArray(values)) throw new TypeError("Expected filter values");
			return (value) => values.some((item) => jsonEqual(item, value)) === (op === "in");
		}
		case "isNull":
			return (value) => value == null;
		case "isNotNull":
			return (value) => value != null;
		case "contains":
		case "startsWith":
		case "endsWith": {
			const { value: expected } = condition;
			if (typeof expected !== "string") throw new TypeError("Expected a string filter value");
			return (value) =>
				typeof value === "string" && (op === "contains" ? value.includes(expected) : value[op](expected));
		}
		case "lt":
		case "lte":
		case "gt":
		case "gte": {
			const expected = scalar(condition.value);
			if (typeof expected !== "string" && typeof expected !== "number")
				throw new TypeError("Expected a comparable filter value");
			return (value) => {
				if (typeof value !== typeof expected) return false;
				const order = compare(scalar(value), expected);
				return op === "lt" ? order < 0 : op === "lte" ? order <= 0 : op === "gt" ? order > 0 : order >= 0;
			};
		}
		default:
			throw new TypeError("Invalid table filter operator");
	}
}
function pageOptions(options: TablePageOptions, directions: readonly Direction[]) {
	const { limit, maxRows = 100_000 } = options;
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
		throw new RangeError("Table page limit must be between 1 and 1000");
	if (!Number.isSafeInteger(maxRows) || maxRows < 1) throw new RangeError("Invalid query materialization limit");
	let after: TablePageCursor | undefined;
	if (options.after !== undefined) {
		const value = copyJson(options.after);
		if (
			!isRecord(value) ||
			value.version !== 1 ||
			typeof value.key !== "string" ||
			!Array.isArray(value.values) ||
			!jsonEqual(value.directions, directions) ||
			value.values.length !== directions.length
		)
			throw new TypeError("Invalid cursor for this query ordering");
		after = { version: 1, key: value.key, values: value.values.map(scalar), directions: [...directions] };
	}
	return { limit, maxRows, after };
}
function fieldValue<T>(row: TableRow<T>, field: string) {
	const value = row.value;
	return isRecord(value) && Object.hasOwn(value, field) ? value[field] : undefined;
}
function orderingFor<T>(select: Selector<T, QueryScalar> | SortField<T>, direction: Direction): Ordering<T> {
	checkedDirection(direction);
	return typeof select === "string"
		? { field: select, select: (row) => scalar(fieldValue(row, select) ?? null), direction }
		: { select, direction };
}
function fieldFilter(
	field: string,
	request: Record<string, unknown>,
): DocumentSelection["filters"][number] | undefined {
	const values =
		request.op === "eq"
			? [request.value]
			: request.op === "in" && Array.isArray(request.values)
				? request.values
				: undefined;
	if (
		!values?.every(
			(value): value is QueryScalar =>
				value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number",
		)
	)
		return undefined;
	return { field, values };
}

function query<T>(fallback: Load<T>, ordering: readonly Ordering<T>[] = [], collection?: Collection<T>): TableQuery<T> {
	async function load(execution: Execution, keys?: readonly string[]) {
		if (keys && !keys.length) return [];
		if (collection && (keys || collection.filters.length)) {
			const result = await collection.read(execution.store, {
				limit: Math.min(Number.MAX_SAFE_INTEGER, execution.maxRows + 1),
				filters: collection.filters,
				...(keys && { keys }),
			});
			if (result) {
				bound(result.length, execution.maxRows);
				return result;
			}
		}
		return fallback(execution);
	}
	function join<Right, Key extends QueryScalar>(
		right: TableQuery<Right>,
		leftKey: Selector<T, Key>,
		rightKey: Selector<Right, Key> | undefined,
		outer: false,
	): TableQuery<{ left: T; right: Right }>;
	function join<Right, Key extends QueryScalar>(
		right: TableQuery<Right>,
		leftKey: Selector<T, Key>,
		rightKey: Selector<Right, Key> | undefined,
		outer: true,
	): TableQuery<{ left: T; right: Right | null }>;
	function join<Right, Key extends QueryScalar>(
		right: TableQuery<Right>,
		leftKey: Selector<T, Key>,
		rightKey: Selector<Right, Key> | undefined,
		outer: boolean,
	) {
		return query<{ left: T; right: Right | null }>(async (execution) => {
			const leftRows = await load(execution);
			// When the right key is omitted, look up the referenced row IDs in one batch.
			const refs = rightKey ? undefined : leftRows.map((row) => scalar(leftKey(row)));
			const keys = refs && [
				...new Set(
					refs.filter(
						(key): key is string =>
							typeof key === "string" && key.length > 0 && !key.includes("\0") && key.isWellFormed(),
					),
				),
			];
			const rightRows = await right[rowsFor](execution, keys);
			const index = new Map<QueryScalar, TableRow<Right>[]>();
			for (const row of rightRows) {
				const key = rightKey ? scalar(rightKey(row)) : row.key;
				if (key === null) continue;
				const bucket = index.get(key);
				if (bucket) bucket.push(row);
				else index.set(key, [row]);
			}
			const rows: TableRow<{ left: T; right: Right | null }>[] = [];
			for (const [i, left] of leftRows.entries()) {
				const key = refs ? (refs[i] ?? null) : scalar(leftKey(left));
				const matches = key === null ? undefined : index.get(key);
				if (matches) {
					for (const right of matches) {
						bound(rows.length + 1, execution.maxRows);
						rows.push({
							key: JSON.stringify([left.key, right.key]),
							sequence: Math.max(left.sequence, right.sequence),
							value: { left: left.value, right: right.value },
						});
					}
				} else if (outer) {
					bound(rows.length + 1, execution.maxRows);
					rows.push({
						key: JSON.stringify([left.key, null]),
						sequence: left.sequence,
						value: { left: left.value, right: null },
					});
				}
			}
			return rows;
		});
	}
	const plan: TableQuery<T> = {
		[rowsFor]: load,
		where(select: Selector<T, unknown> | string, input: unknown) {
			const condition = copyJson(input);
			if (!isRecord(condition)) throw new TypeError("Invalid table filter");
			const matches = conditionTest(condition);
			const filter = typeof select === "string" && collection ? fieldFilter(select, condition) : undefined;
			const choose = typeof select === "string" ? (row: TableRow<T>) => fieldValue(row, select) : select;
			return query<T>(
				async (execution) => (await load(execution)).filter((row) => matches(choose(row))),
				ordering,
				collection && filter ? { ...collection, filters: [...collection.filters, filter] } : undefined,
			);
		},
		innerJoin: <Right, Key extends QueryScalar>(
			right: TableQuery<Right>,
			leftKey: Selector<T, Key>,
			rightKey?: Selector<Right, Key | null>,
		) => join(right, leftKey, rightKey, false),
		leftJoin: <Right, Key extends QueryScalar>(
			right: TableQuery<Right>,
			leftKey: Selector<T, Key>,
			rightKey?: Selector<Right, Key | null>,
		) => join(right, leftKey, rightKey, true),
		select: (project) =>
			query(async (execution) => (await load(execution)).map((row) => ({ ...row, value: cloneJson(project(row)) }))),
		orderBy: (select, direction = "asc") => query(fallback, [orderingFor(select, direction)], collection),
		thenBy: (select, direction = "asc") => query(fallback, [...ordering, orderingFor(select, direction)], collection),
		async page(store, options) {
			const directions = ordering.map((order) => order.direction);
			const { limit, maxRows, after } = pageOptions(options, directions);
			const [first] = ordering;
			const nativeOrder =
				first?.field && ordering.length === 1 ? { field: first.field, direction: first.direction } : undefined;
			const direct =
				(ordering.length === 0 || nativeOrder) && collection
					? await collection.read(store, {
							limit: Math.min(limit, maxRows) + 1,
							filters: collection.filters,
							...(nativeOrder && { order: nativeOrder }),
							...(after && {
								after: { key: after.key, ...(nativeOrder && { value: after.values[0] ?? null }) },
							}),
						})
					: undefined;
			const loaded = direct ?? (await load({ store, maxRows }));
			bound(loaded.length, maxRows);
			const eligible: { row: TableRow<T>; key: string; values: QueryScalar[] }[] = [];
			function compareKeys(
				left: { key: string; values: readonly QueryScalar[] },
				right: { key: string; values: readonly QueryScalar[] },
			) {
				for (const [index, direction] of directions.entries()) {
					const order = compare(left.values[index] ?? null, right.values[index] ?? null);
					if (order !== 0) return direction === "asc" ? order : -order;
				}
				return compareRecordKeys(left.key, right.key);
			}
			for (const row of loaded) {
				const item = { key: row.key, row, values: ordering.map((order) => scalar(order.select(row))) };
				if (after && compareKeys(item, after) <= 0) continue;
				eligible.push(item);
				// Keep one extra candidate to decide whether there is a next page.
				if (eligible.length === 2 * (limit + 1)) {
					eligible.sort(compareKeys);
					eligible.length = limit + 1;
				}
			}
			eligible.sort(compareKeys);
			const items = eligible.slice(0, limit).map(({ row }) => row);
			const last = eligible[limit - 1];
			if (!last || eligible.length <= limit) return { items };
			return { items, next: { version: 1, key: last.row.key, values: last.values, directions } };
		},
	};
	return Object.freeze(plan);
}

/** Scan a table at most once per query execution, including self joins. */
export function tableQuery<T>(table: Table<T>, readPage: LoadPage<T>): TableQuery<T> {
	const scans = new WeakMap<Execution, Promise<readonly TableRow<T>[]>>();
	return query(
		async (execution) => {
			let rows = scans.get(execution);
			if (!rows) {
				rows = table.list(execution.store);
				scans.set(execution, rows);
			}
			const result = await rows;
			bound(result.length, execution.maxRows);
			return result;
		},
		[],
		{ read: readPage, filters: [] },
	);
}

export type QueryProjectionOptions<T> = {
	readonly query: TableQuery<T> | (() => TableQuery<T>);
	readonly page: TablePageOptions | (() => TablePageOptions);
	/** Return true to admit a reader. Read grants through the supplied snapshot and filter for this caller before constructing the query. */
	authorize(store: ConversationReadStore): Promise<boolean>;
};
export interface QueryProjection<T> {
	read(context?: Context): Promise<TablePage<T>>;
	/** Unsubscribe when unmounting. Denied or failed reads clear the previous data. */
	live(options?: ResourceViewOptions): ResourceView<TablePage<T>>;
}

/** Bind a relational query to an authorized committed snapshot. No application tables are exposed by this binding. */
export function createQueryProjection<T>(
	store: Pick<ConversationStore, "observationSource">,
	options: QueryProjectionOptions<T>,
): QueryProjection<T> {
	if (!store.observationSource) throw new TypeError("Query projections require an observable store");
	const source = store.observationSource(async (read) => {
		const plan = typeof options.query === "function" ? options.query() : options.query;
		const page = typeof options.page === "function" ? options.page() : options.page;
		// Capture the boundary before authorization can yield to another caller.
		const request = cloneJson(page);
		const access = await options.authorize(read);
		if (access !== true) throw new Error("Table query access denied");
		return plan.page(read, request);
	});
	const read = async (context: Context = BACKGROUND_CONTEXT) => (await source.read(context)).value;
	return {
		read,
		live: (options) => createSnapshotView(source, options),
	};
}
