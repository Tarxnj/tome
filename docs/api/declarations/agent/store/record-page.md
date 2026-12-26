# packages/agent/src/store/record-page.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/record-page.ts`](../../../../../packages/agent/src/store/record-page.ts).

## Symbol `readRecordCursor`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-page.ts#L9).

```ts
export declare function readRecordCursor(cursor: Cursor): number;
```

Referenced declarations: [`Cursor`](../conversations/conversation-records.md#symbol-cursor).

## Symbol `recordPage`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-page.ts#L18).

```ts
export declare function recordPage<Row, Item extends {
	readonly id: number;
}>(rows: readonly Row[], limit: number, decode: (row: Row) => Item): Page<Item>;
```

Referenced declarations: [`Page`](../conversations/conversation-records.md#symbol-page).

## Symbol `recordPageSize`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/record-page.ts#L4).

```ts
export declare function recordPageSize(limit: number): number;
```
