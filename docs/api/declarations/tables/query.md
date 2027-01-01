# packages/tables/src/query.ts

[API index](../../README.md)

Source: [`packages/tables/src/query.ts`](../../../../packages/tables/src/query.ts).

## Symbol `Direction`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L11).

```ts
type Direction = "asc" | "desc";
```

## Symbol `Execution`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L86).

```ts
type Execution = {
	store: ReadStore;
	maxRows: number;
};
```

Referenced declarations: [`ReadStore`](query.md#symbol-readstore).

## Symbol `Load`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L90).

```ts
type Load<T> = (execution: Execution, keys?: readonly string[]) => Promise<readonly TableRow<T>[]>;
```

Referenced declarations: [`Execution`](query.md#symbol-execution), [`TableRow`](index.md#symbol-tablerow).

## Symbol `OrderedCondition`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L18).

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

[Source declaration](../../../../packages/tables/src/query.ts#L365).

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
| `read` | [Source](../../../../packages/tables/src/query.ts#L366) |
| `live` | [Source](../../../../packages/tables/src/query.ts#L368) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context), [`ResourceView`](../kit/client/resource-view.md#symbol-resourceview), [`ResourceViewOptions`](../kit/client/resource-view.md#symbol-resourceviewoptions), [`TablePage`](query.md#symbol-tablepage).

## Symbol `QueryProjectionOptions`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L359).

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

[Source declaration](../../../../packages/tables/src/query.ts#L10).

```ts
export type QueryScalar = DocumentScalar;
```

Referenced declarations: [`DocumentScalar`](../agent/documents/document-contracts.md#symbol-documentscalar).

## Symbol `ReadStore`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L12).

```ts
type ReadStore = Pick<ConversationReadStore, "documents">;
```

Referenced declarations: [`ConversationReadStore`](../agent/store/conversation-store.md#symbol-conversationreadstore).

## Symbol `Selector`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L17).

```ts
type Selector<T, Value> = (row: TableRow<T>) => Value;
```

Referenced declarations: [`TableRow`](index.md#symbol-tablerow).

## Symbol `SortField`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L13).

```ts
type SortField<T> = Extract<{
	[K in keyof T]-?: Exclude<T[K], undefined> extends QueryScalar ? K : never;
}[keyof T], string>;
```

Referenced declarations: [`QueryScalar`](query.md#symbol-queryscalar).

## Symbol `TableCondition`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L25).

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

[Source declaration](../../../../packages/tables/src/query.ts#L44).

```ts
export type TablePage<T> = {
	readonly items: readonly TableRow<T>[];
	readonly next?: TablePageCursor;
};
```

Referenced declarations: [`TablePageCursor`](query.md#symbol-tablepagecursor), [`TableRow`](index.md#symbol-tablerow).

## Symbol `TablePageCursor`

Kind: type.

[Source declaration](../../../../packages/tables/src/query.ts#L32).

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

[Source declaration](../../../../packages/tables/src/query.ts#L38).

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

[Source declaration](../../../../packages/tables/src/query.ts#L47).

```ts
export interface TableQuery<T> {
	readonly [rowsFor]: Load<T>;
	/** Named fields let stores filter the collection before decoding rows. */
	where<Field extends Extract<keyof T, string>>(field: Field, condition: NoInfer<TableCondition<T[Field]>>): TableQuery<T>;
	where<Value extends string>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	where<Value extends number>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	where<Value>(select: Selector<T, Value>, condition: NoInfer<TableCondition<Value>>): TableQuery<T>;
	/** Null join keys never match. Duplicate keys produce one result per matching pair. */
	innerJoin<Right>(right: TableQuery<Right>, leftKey: Selector<T, string | null>): TableQuery<{
		left: T;
		right: Right;
	}>;
	innerJoin<Right, Key extends QueryScalar>(right: TableQuery<Right>, leftKey: Selector<T, Key>, rightKey: Selector<Right, NoInfer<Key> | null>): TableQuery<{
		left: T;
		right: Right;
	}>;
	leftJoin<Right>(right: TableQuery<Right>, leftKey: Selector<T, string | null>): TableQuery<{
		left: T;
		right: Right | null;
	}>;
	leftJoin<Right, Key extends QueryScalar>(right: TableQuery<Right>, leftKey: Selector<T, Key>, rightKey: Selector<Right, NoInfer<Key> | null>): TableQuery<{
		left: T;
		right: Right | null;
	}>;
	/** Preserve row identity while projecting its value. */
	select<Value>(project: Selector<T, Value>): TableQuery<Value>;
	/** Replace the ordering. The unique result key always breaks ties. */
	orderBy(select: Selector<T, QueryScalar> | SortField<T>, direction?: Direction): TableQuery<T>;
	thenBy(select: Selector<T, QueryScalar> | SortField<T>, direction?: Direction): TableQuery<T>;
	/** The caller supplies one authorized read transaction. Prefer createQueryProjection at a service boundary. */
	page(store: ReadStore, options: TablePageOptions): Promise<TablePage<T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `[rowsFor]` | [Source](../../../../packages/tables/src/query.ts#L48) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L50) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L54) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L55) |
| `where` | [Source](../../../../packages/tables/src/query.ts#L56) |
| `innerJoin` | [Source](../../../../packages/tables/src/query.ts#L58) |
| `innerJoin` | [Source](../../../../packages/tables/src/query.ts#L62) |
| `leftJoin` | [Source](../../../../packages/tables/src/query.ts#L67) |
| `leftJoin` | [Source](../../../../packages/tables/src/query.ts#L71) |
| `select` | [Source](../../../../packages/tables/src/query.ts#L77) |
| `orderBy` | [Source](../../../../packages/tables/src/query.ts#L79) |
| `thenBy` | [Source](../../../../packages/tables/src/query.ts#L80) |
| `page` | [Source](../../../../packages/tables/src/query.ts#L82) |

Referenced declarations: [`Direction`](query.md#symbol-direction), [`Load`](query.md#symbol-load), [`QueryScalar`](query.md#symbol-queryscalar), [`ReadStore`](query.md#symbol-readstore), [`Selector`](query.md#symbol-selector), [`SortField`](query.md#symbol-sortfield), [`TableCondition`](query.md#symbol-tablecondition), [`TablePage`](query.md#symbol-tablepage), [`TablePageOptions`](query.md#symbol-tablepageoptions), [`rowsFor`](query.md#symbol-rowsfor).

## Symbol `createQueryProjection`

Kind: function.

[Source declaration](../../../../packages/tables/src/query.ts#L372).

```ts
export declare function createQueryProjection<T>(store: Pick<ConversationStore, "observationSource">, options: QueryProjectionOptions<T>): QueryProjection<T>;
```

Referenced declarations: [`ConversationStore`](../agent/store/conversation-store.md#symbol-conversationstore), [`QueryProjection`](query.md#symbol-queryprojection), [`QueryProjectionOptions`](query.md#symbol-queryprojectionoptions).

## Symbol `rowsFor`

Kind: value.

[Source declaration](../../../../packages/tables/src/query.ts#L91).

```ts
declare const rowsFor: unique symbol;
```
