# packages/tables/src/query.ts

[API index](../../README.md)

Source: [`packages/tables/src/query.ts`](../../../../packages/tables/src/query.ts).

## Symbol `Direction`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L10).

```ts
type Direction = "asc" | "desc";
```

## Symbol `Execution`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L68).

```ts
type Execution = {
	store: ReadStore;
	maxRows: number;
};
```

Referenced declarations: [`ReadStore`](query.md#symbol-readstore).

## Symbol `Load`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L70).

```ts
type Load<T> = (execution: Execution) => Promise<readonly TableRow<T>[]>;
```

Referenced declarations: [`Execution`](query.md#symbol-execution), [`TableRow`](index.md#symbol-tablerow).

## Symbol `OrderedCondition`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L13).

```ts
type OrderedCondition<Value> = ([Value] extends [string | number] ? {
	readonly op: "lt" | "lte" | "gt" | "gte";
	readonly value: Value;
} : never) | ([Value] extends [string] ? {
	readonly op: "startsWith" | "endsWith" | "contains";
	readonly value: string;
} : never);
```

## Symbol `QueryProjection`

Kind: interface.

[Source declaration](../../../../packages/tables/src/query.ts#L290).

```ts
export interface QueryProjection<T> {
	read(context?: Context): Promise<TablePage<T>>;
	/** Unsubscribe when unmounting. Denied or failed reads clear the previous data. */
	live(options?: ResourceViewOptions): ResourceView<TablePage<T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../packages/tables/src/query.ts#L291) |
| `live` | [Source](../../../../packages/tables/src/query.ts#L293) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context), [`ResourceView`](../kit/client/resource-view.md#symbol-resourceview), [`ResourceViewOptions`](../kit/client/resource-view.md#symbol-resourceviewoptions), [`TablePage`](query.md#symbol-tablepage).

## Symbol `QueryProjectionOptions`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L284).

```ts
export type QueryProjectionOptions<T> = {
	readonly query: TableQuery<T> | (() => TableQuery<T>);
	readonly page: TablePageOptions | (() => TablePageOptions);
	/** Return true to admit a reader. Read grants through the supplied snapshot and filter for this caller before constructing the query. */
	authorize(store: ConversationReadStore): Promise<boolean>;
};
```

Referenced declarations: [`ConversationReadStore`](../agent/store/conversation-store.md#symbol-conversationreadstore), [`TablePageOptions`](query.md#symbol-tablepageoptions), [`TableQuery`](query.md#symbol-tablequery).

## Symbol `QueryScalar`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L9).

```ts
export type QueryScalar = null | boolean | number | string;
```

## Symbol `ReadStore`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L11).

```ts
type ReadStore = Pick<ConversationReadStore, "documents">;
```

Referenced declarations: [`ConversationReadStore`](../agent/store/conversation-store.md#symbol-conversationreadstore).

## Symbol `Selector`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L12).

```ts
type Selector<T, Value> = (row: TableRow<T>) => Value;
```

Referenced declarations: [`TableRow`](index.md#symbol-tablerow).

## Symbol `TableCondition`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L20).

```ts
export type TableCondition<Value> = {
	readonly op: "eq" | "ne";
	readonly value: Value;
} | {
	readonly op: "in" | "notIn";
	readonly values: readonly Value[];
} | {
	readonly op: "isNull" | "isNotNull";
} | ([Value] extends [null | undefined] ? never : OrderedCondition<NonNullable<Value>>);
```

Referenced declarations: [`OrderedCondition`](query.md#symbol-orderedcondition).

## Symbol `TablePage`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L39).

```ts
export type TablePage<T> = {
	readonly items: readonly TableRow<T>[];
	readonly next?: TablePageCursor;
};
```

Referenced declarations: [`TablePageCursor`](query.md#symbol-tablepagecursor), [`TableRow`](index.md#symbol-tablerow).

## Symbol `TablePageCursor`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L27).

```ts
export type TablePageCursor = {
	readonly version: 1;
	readonly key: string;
	readonly values: readonly QueryScalar[];
	readonly directions: readonly Direction[];
};
```

Referenced declarations: [`Direction`](query.md#symbol-direction), [`QueryScalar`](query.md#symbol-queryscalar).

## Symbol `TablePageOptions`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L33).

```ts
export type TablePageOptions = {
	readonly limit: number;
	readonly after?: TablePageCursor;
	/** Reject a plan that materializes more rows. Defaults to 100,000 per relation. */
	readonly maxRows?: number;
};
```

Referenced declarations: [`TablePageCursor`](query.md#symbol-tablepagecursor).

## Symbol `TableQuery`

Kind: interface.

[Source declaration](../../../../packages/tables/src/query.ts#L42).

```ts
export interface TableQuery<T> {
	readonly [rowsFor]: Load<T>;
	where<Value extends string>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	where<Value extends number>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	where<Value>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	/** Null join keys never match. Duplicate keys produce one result per matching pair. */
	innerJoin<Right, Key extends QueryScalar>(right: TableQuery<Right>, leftKey: Selector<T, Key>, rightKey: Selector<Right, NoInfer<Key> | null>): TableQuery<{
		left: T;
		right: Right;
	}>;
	leftJoin<Right, Key extends QueryScalar>(right: TableQuery<Right>, leftKey: Selector<T, Key>, rightKey: Selector<Right, NoInfer<Key> | null>): TableQuery<{
		left: T;
		right: Right | null;
	}>;
	/** Preserve row identity while projecting its value. */
	select<Value>(project: Selector<T, Value>): TableQuery<Value>;
	/** Replace the ordering. The unique result key always breaks ties. */
	orderBy(select: Selector<T, QueryScalar>, direction?: Direction): TableQuery<T>;
	thenBy(select: Selector<T, QueryScalar>, direction?: Direction): TableQuery<T>;
	/** The caller supplies one authorized read transaction. Prefer createQueryProjection at a service boundary. */
	page(store: ReadStore, options: TablePageOptions): Promise<TablePage<T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `[rowsFor]` | [Source](../../../../packages/tables/src/query.ts#L43) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L44) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L45) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L46) |
| `innerJoin` | [Source](../../../../packages/tables/src/query.ts#L48) |
| `leftJoin` | [Source](../../../../packages/tables/src/query.ts#L53) |
| `select` | [Source](../../../../packages/tables/src/query.ts#L59) |
| `orderBy` | [Source](../../../../packages/tables/src/query.ts#L61) |
| `thenBy` | [Source](../../../../packages/tables/src/query.ts#L62) |
| `page` | [Source](../../../../packages/tables/src/query.ts#L64) |

Referenced declarations: [`Direction`](query.md#symbol-direction), [`Load`](query.md#symbol-load), [`QueryScalar`](query.md#symbol-queryscalar), [`ReadStore`](query.md#symbol-readstore), [`Selector`](query.md#symbol-selector), [`TableCondition`](query.md#symbol-tablecondition), [`TablePage`](query.md#symbol-tablepage), [`TablePageOptions`](query.md#symbol-tablepageoptions), [`rowsFor`](query.md#symbol-rowsfor).

## Symbol `createQueryProjection`

Kind: function.

[Source declaration](../../../../packages/tables/src/query.ts#L297).

```ts
export declare function createQueryProjection<T>(store: Pick<ConversationStore, "observationSource">, options: QueryProjectionOptions<T>): QueryProjection<T>;
```

Referenced declarations: [`ConversationStore`](../agent/store/conversation-store.md#symbol-conversationstore), [`QueryProjection`](query.md#symbol-queryprojection), [`QueryProjectionOptions`](query.md#symbol-queryprojectionoptions).

## Symbol `rowsFor`

Kind: value.

[Source declaration](../../../../packages/tables/src/query.ts#L71).

```ts
declare const rowsFor: unique symbol;
```
