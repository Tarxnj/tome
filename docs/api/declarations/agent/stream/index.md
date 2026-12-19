# packages/agent/src/stream/index.ts

[API index](../../../README.md)

Source: [`packages/agent/src/stream/index.ts`](../../../../../packages/agent/src/stream/index.ts).

## Symbol `LiveStreamHub`

Kind: class.

[Source declaration](../../../../../packages/agent/src/stream/index.ts#L16).

```ts
export declare class LiveStreamHub implements LiveStreamSink {
	constructor(options?: {
		readonly onError?: (error: unknown) => void;
	});
	publish(event: AgentStreamEvent): void;
	subscribe(conversationId: ConversationId, listener: (event: AgentStreamEvent) => void): () => void;
	subscribeAll(listener: (event: AgentStreamEvent) => void): () => void;
	watch(conversationId: ConversationId, context?: Context): NativeWatchHandle<AgentStreamEvent | undefined>;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/agent/src/stream/index.ts#L23) |
| `publish` | [Source](../../../../../packages/agent/src/stream/index.ts#L27) |
| `subscribe` | [Source](../../../../../packages/agent/src/stream/index.ts#L40) |
| `subscribeAll` | [Source](../../../../../packages/agent/src/stream/index.ts#L56) |
| `watch` | [Source](../../../../../packages/agent/src/stream/index.ts#L64) |
| `close` | [Source](../../../../../packages/agent/src/stream/index.ts#L89) |

Referenced declarations: [`AgentStreamEvent`](agent-stream-events.md#symbol-agentstreamevent), [`Context`](../../core/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`LiveStreamSink`](index.md#symbol-livestreamsink), [`NativeWatchHandle`](../../core/watch.md#symbol-nativewatchhandle).

## Symbol `LiveStreamSink`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/stream/index.ts#L7).

```ts
export interface LiveStreamSink {
	publish(event: AgentStreamEvent): void;
	subscribe(conversationId: ConversationId, listener: (event: AgentStreamEvent) => void): () => void;
	subscribeAll(listener: (event: AgentStreamEvent) => void): () => void;
	watch(conversationId: ConversationId, context?: Context): NativeWatchHandle<AgentStreamEvent | undefined>;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `publish` | [Source](../../../../../packages/agent/src/stream/index.ts#L8) |
| `subscribe` | [Source](../../../../../packages/agent/src/stream/index.ts#L9) |
| `subscribeAll` | [Source](../../../../../packages/agent/src/stream/index.ts#L10) |
| `watch` | [Source](../../../../../packages/agent/src/stream/index.ts#L11) |
| `close` | [Source](../../../../../packages/agent/src/stream/index.ts#L12) |

Referenced declarations: [`AgentStreamEvent`](agent-stream-events.md#symbol-agentstreamevent), [`Context`](../../core/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`NativeWatchHandle`](../../core/watch.md#symbol-nativewatchhandle).
