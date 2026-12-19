# packages/agent/src/runtime/conversation-ownership.ts

[API index](../../../README.md)

Source: [`packages/agent/src/runtime/conversation-ownership.ts`](../../../../../packages/agent/src/runtime/conversation-ownership.ts).

## Symbol `createOwnedConversation`

Kind: function.

[Source declaration](../../../../../packages/agent/src/runtime/conversation-ownership.ts#L44).

```ts
export declare function createOwnedConversation(engine: DurableEngine, transaction: ConversationTransaction, options: CreateConversationOptions & {
	readonly ownerRunId: string;
}): Promise<ConversationRecord>;
```

Referenced declarations: [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationTransaction`](../store/conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](../store/conversation-store.md#symbol-createconversationoptions), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine).
