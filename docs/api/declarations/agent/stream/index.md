# packages/agent/src/stream/index.ts

[API index](../../../README.md)

Source: [`packages/agent/src/stream/index.ts`](../../../../../packages/agent/src/stream/index.ts).

## Symbol `LiveStreamHub`

Kind: class.

[Source declaration](../../../../../packages/agent/src/stream/index.ts#L17).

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
| `constructor` | [Source](../../../../../packages/agent/src/stream/index.ts#L24) |
| `publish` | [Source](../../../../../packages/agent/src/stream/index.ts#L28) |
| `subscribe` | [Source](../../../../../packages/agent/src/stream/index.ts#L42) |
| `subscribeAll` | [Source](../../../../../packages/agent/src/stream/index.ts#L52) |
| `watch` | [Source](../../../../../packages/agent/src/stream/index.ts#L57) |
| `close` | [Source](../../../../../packages/agent/src/stream/index.ts#L82) |

Referenced declarations: [`AgentStreamEvent`](agent-stream-events.md#symbol-agentstreamevent), [`Context`](../../spine/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`LiveStreamSink`](index.md#symbol-livestreamsink), [`NativeWatchHandle`](../../spine/state/watch.md#symbol-nativewatchhandle).

## Symbol `LiveStreamSink`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/stream/index.ts#L8).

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
| `publish` | [Source](../../../../../packages/agent/src/stream/index.ts#L9) |
| `subscribe` | [Source](../../../../../packages/agent/src/stream/index.ts#L10) |
| `subscribeAll` | [Source](../../../../../packages/agent/src/stream/index.ts#L11) |
| `watch` | [Source](../../../../../packages/agent/src/stream/index.ts#L12) |
| `close` | [Source](../../../../../packages/agent/src/stream/index.ts#L13) |

Referenced declarations: [`AgentStreamEvent`](agent-stream-events.md#symbol-agentstreamevent), [`Context`](../../spine/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`NativeWatchHandle`](../../spine/state/watch.md#symbol-nativewatchhandle).
