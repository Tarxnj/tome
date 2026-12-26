# packages/agent/src/documents/commit-group.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/commit-group.ts`](../../../../../packages/agent/src/documents/commit-group.ts).

## Symbol `flushDeferredDocuments`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/commit-group.ts#L36).

```ts
export declare function flushDeferredDocuments(store: Pick<ConversationStore, "documents">, { closing }?: {
	closing?: boolean;
}): Promise<void>;
```

Referenced declarations: [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore).

## Symbol `transactionDocuments`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/commit-group.ts#L124).

```ts
export declare function transactionDocuments(owner: DocumentStorage, bound: DocumentStorage, scope: ApplicationTransactionScope): Documents;
```

Referenced declarations: [`ApplicationTransactionScope`](../../core/engine/transactions.md#symbol-applicationtransactionscope), [`DocumentStorage`](document-contracts.md#symbol-documentstorage), [`Documents`](document-service.md#symbol-documents).
