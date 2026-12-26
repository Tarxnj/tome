# packages/tables/src/index.ts

[API index](../../README.md)

Source: [`packages/tables/src/index.ts`](../../../../packages/tables/src/index.ts).

## Symbol `ReadStore`

Kind: type.

[Source declaration](../../../../packages/tables/src/index.ts#L6).

```ts
type ReadStore = Pick<ConversationReadStore, "documents">;
```

Referenced declarations: [`ConversationReadStore`](../agent/store/conversation-store.md#symbol-conversationreadstore).

## Symbol `Table`

Kind: interface.

[Source declaration](../../../../packages/tables/src/index.ts#L11).

```ts
export interface Table<T> {
	readonly name: string;
	get(store: ReadStore, key: string): Promise<T | undefined>;
	list(store: ReadStore): Promise<readonly TableRow<T>[]>;
	put(store: WriteStore, key: string, value: T): Promise<void>;
	delete(store: WriteStore, key: string): Promise<boolean>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/tables/src/index.ts#L12) |
| `get` | [Source](../../../../packages/tables/src/index.ts#L13) |
| `list` | [Source](../../../../packages/tables/src/index.ts#L14) |
| `put` | [Source](../../../../packages/tables/src/index.ts#L15) |
| `delete` | [Source](../../../../packages/tables/src/index.ts#L16) |

Referenced declarations: [`ReadStore`](index.md#symbol-readstore), [`TableRow`](index.md#symbol-tablerow), [`WriteStore`](index.md#symbol-writestore).

## Symbol `TableRow`

Kind: type.

[Source declaration](../../../../packages/tables/src/index.ts#L9).

```ts
export type TableRow<T> = {
	readonly key: string;
	readonly sequence: number;
	readonly value: T;
};
```

## Symbol `WriteStore`

Kind: type.

[Source declaration](../../../../packages/tables/src/index.ts#L7).

```ts
type WriteStore = Pick<ConversationStore, "documents">;
```

Referenced declarations: [`ConversationStore`](../agent/store/conversation-store.md#symbol-conversationstore).

## Symbol `defineTable`

Kind: function.

[Source declaration](../../../../packages/tables/src/index.ts#L33).

```ts
export declare function defineTable<Schema extends TSchema>(name: string, schema: Schema): Table<Static<Schema>>;
```

Referenced declarations: [`Table`](index.md#symbol-table).
