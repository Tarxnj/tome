# packages/tables/src/index.ts

[API index](../../README.md)

Source: [`packages/tables/src/index.ts`](../../../../packages/tables/src/index.ts).

## Symbol `ReadStore`

Kind: type.

[Source declaration](../../../../packages/tables/src/index.ts#L26).

```ts
type ReadStore = Pick<ConversationReadStore, "documents">;
```

Referenced declarations: [`ConversationReadStore`](../agent/store/conversation-store.md#symbol-conversationreadstore).

## Symbol `Table`

Kind: interface.

[Source declaration](../../../../packages/tables/src/index.ts#L31).

```ts
export interface Table<T> {
	readonly name: string;
	get(store: ReadStore, key: string): Promise<T | undefined>;
	list(store: ReadStore): Promise<readonly TableRow<T>[]>;
	/** Build a relational plan. Execute it inside an authorized store snapshot. */
	query(): TableQuery<T>;
	put(store: WriteStore, key: string, value: T): Promise<void>;
	delete(store: WriteStore, key: string): Promise<boolean>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/tables/src/index.ts#L32) |
| `get` | [Source](../../../../packages/tables/src/index.ts#L33) |
| `list` | [Source](../../../../packages/tables/src/index.ts#L34) |
| `query` | [Source](../../../../packages/tables/src/index.ts#L36) |
| `put` | [Source](../../../../packages/tables/src/index.ts#L37) |
| `delete` | [Source](../../../../packages/tables/src/index.ts#L38) |

Referenced declarations: [`ReadStore`](index.md#symbol-readstore), [`TableQuery`](query.md#symbol-tablequery), [`TableRow`](index.md#symbol-tablerow), [`WriteStore`](index.md#symbol-writestore).

## Symbol `TableRow`

Kind: type.

[Source declaration](../../../../packages/tables/src/index.ts#L29).

```ts
export type TableRow<T> = {
	readonly key: string;
	readonly sequence: number;
	readonly value: T;
};
```

## Symbol `WriteStore`

Kind: type.

[Source declaration](../../../../packages/tables/src/index.ts#L27).

```ts
type WriteStore = Pick<ConversationStore, "documents">;
```

Referenced declarations: [`ConversationStore`](../agent/store/conversation-store.md#symbol-conversationstore).

## Symbol `defineTable`

Kind: function.

[Source declaration](../../../../packages/tables/src/index.ts#L47).

```ts
export declare function defineTable<Schema extends TSchema>(name: string, schema: Schema): Table<Static<Schema>>;
```

Referenced declarations: [`Table`](index.md#symbol-table).
