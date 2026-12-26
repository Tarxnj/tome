# packages/agent/src/store/history-validation.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/history-validation.ts`](../../../../../packages/agent/src/store/history-validation.ts).

## Symbol `parseAppendedEntries`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L220).

```ts
export declare function parseAppendedEntries(text: string): EntryRecord[];
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `parseEntryEdits`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L242).

```ts
export declare function parseEntryEdits(text: string): NonNullable<EntryRecord["edits"]>;
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `parseEntryMessages`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L231).

```ts
export declare function parseEntryMessages(text: string): Message[];
```

Referenced declarations: [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `parseProgress`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L258).

```ts
export declare function parseProgress(text: string): StreamProgressPayload;
```

Referenced declarations: [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload).

## Symbol `snapshotProgress`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/history-validation.ts#L263).

```ts
export declare function snapshotProgress(conversationId: ConversationId, runId: string, key: string, payload: StreamProgressPayload, updatedAt?: number): StreamProgressRecord;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../conversations/conversation-records.md#symbol-streamprogressrecord).
