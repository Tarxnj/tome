# packages/agent/src/documents/fork-documents.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/fork-documents.ts`](../../../../../packages/agent/src/documents/fork-documents.ts).

## Symbol `readForkDocuments`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/fork-documents.ts#L36).

```ts
export declare function readForkDocuments(history: readonly HistorySegment[], child: ConversationId, at: number, read: (id: ConversationId, through: number) => Promise<readonly StoredDocument[]>): Promise<Iterable<StoredDocument>>;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`HistorySegment`](../store/fork-history.md#symbol-historysegment), [`StoredDocument`](document-contracts.md#symbol-storeddocument).
