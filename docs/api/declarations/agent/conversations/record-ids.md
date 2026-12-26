# packages/agent/src/conversations/record-ids.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/record-ids.ts`](../../../../../packages/agent/src/conversations/record-ids.ts).

## Symbol `ConversationId`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L4).

```ts
export type ConversationId = Id<"conversation">;
```

Referenced declarations: [`Id`](record-ids.md#symbol-id).

## Symbol `EntryId`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L6).

```ts
export type EntryId = Id<"entry">;
```

Referenced declarations: [`Id`](record-ids.md#symbol-id).

## Symbol `Id`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L2).

```ts
export type Id<Tag extends string> = number & {
	readonly __idBrand: Tag;
};
```

## Symbol `SubmissionId`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L8).

```ts
export type SubmissionId = Id<"submission">;
```

Referenced declarations: [`Id`](record-ids.md#symbol-id).

## Symbol `conversationId`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L21).

```ts
export declare function conversationId(value: number): ConversationId;
```

Referenced declarations: [`ConversationId`](record-ids.md#symbol-conversationid).

## Symbol `entryId`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L26).

```ts
export declare function entryId(value: number): EntryId;
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid).

## Symbol `idFromNumber`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L15).

```ts
export declare function idFromNumber<T extends Id<string>>(value: number): Id<T["__idBrand"]>;
```

Referenced declarations: [`Id`](record-ids.md#symbol-id).

## Symbol `submissionId`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L31).

```ts
export declare function submissionId(value: number): SubmissionId;
```

Referenced declarations: [`SubmissionId`](record-ids.md#symbol-submissionid).

## Symbol `validateStorageKey`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/record-ids.ts#L36).

```ts
export declare function validateStorageKey(value: string, field: string): void;
```
