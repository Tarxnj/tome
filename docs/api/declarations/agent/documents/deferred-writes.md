# packages/agent/src/documents/deferred-writes.ts

[API index](../../../README.md)

Source: [`packages/agent/src/documents/deferred-writes.ts`](../../../../../packages/agent/src/documents/deferred-writes.ts).

## Symbol `DeferredDocument`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/documents/deferred-writes.ts#L11).

```ts
export interface DeferredDocument<T> {
	read(): T;
	write(value: T): void;
	update(change: (current: T) => T): void;
	subscribe(listener: (value: T) => void): () => void;
	flush(): Promise<void>;
	commitWith<R>(work: (transaction: ConversationTransaction) => Promise<R>): Promise<R>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L12) |
| `write` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L13) |
| `update` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L14) |
| `subscribe` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L15) |
| `flush` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L16) |
| `commitWith` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L17) |
| `close` | [Source](../../../../../packages/agent/src/documents/deferred-writes.ts#L18) |

Referenced declarations: [`ConversationTransaction`](../store/conversation-store.md#symbol-conversationtransaction).

## Symbol `openDeferredDocument`

Kind: function.

[Source declaration](../../../../../packages/agent/src/documents/deferred-writes.ts#L22).

```ts
export declare function openDeferredDocument<D extends DocumentDefinition>(store: ConversationStore, handle: DocumentHandle<D>, { withinMs, onError }?: {
	withinMs?: number;
	onError?: (error: unknown) => void;
}): Promise<DeferredDocument<DocumentValue<D>>>;
```

Referenced declarations: [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`DeferredDocument`](deferred-writes.md#symbol-deferreddocument), [`DocumentDefinition`](document-contracts.md#symbol-documentdefinition), [`DocumentHandle`](document-contracts.md#symbol-documenthandle), [`DocumentValue`](document-contracts.md#symbol-documentvalue).
