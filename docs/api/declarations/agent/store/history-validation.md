# packages/agent/src/store/history-validation.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/history-validation.ts`](../../../../../packages/agent/src/store/history-validation.ts).

## Symbol `parseAppendedEntries`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L208).

```ts
export declare function parseAppendedEntries(text: string): EntryRecord[];
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `parseEntryEdits`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L230).

```ts
export declare function parseEntryEdits(text: string): NonNullable<EntryRecord["edits"]>;
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `parseEntryMessages`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L219).

```ts
export declare function parseEntryMessages(text: string): Message[];
```

Referenced declarations: [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `parseProgress`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L241).

```ts
export declare function parseProgress(text: string): StreamProgressPayload;
```

Referenced declarations: [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload).
