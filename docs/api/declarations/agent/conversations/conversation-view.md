# packages/agent/src/conversations/conversation-view.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/conversation-view.ts`](../../../../../packages/agent/src/conversations/conversation-view.ts).

## Symbol `ConversationLiveProjection`

Kind: class.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-view.ts#L181).

```ts
export declare class ConversationLiveProjection {
	current(id: ConversationId): ConversationLiveState;
	accept(event: AgentStreamEvent): void;
	clear(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `current` | [Source](../../../../../packages/agent/src/conversations/conversation-view.ts#L184) |
| `accept` | [Source](../../../../../packages/agent/src/conversations/conversation-view.ts#L189) |
| `clear` | [Source](../../../../../packages/agent/src/conversations/conversation-view.ts#L252) |

Referenced declarations: [`AgentStreamEvent`](../stream/agent-stream-events.md#symbol-agentstreamevent), [`ConversationId`](record-ids.md#symbol-conversationid), [`ConversationLiveState`](conversation-view.md#symbol-conversationlivestate).

## Symbol `ConversationLiveState`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-view.ts#L82).

```ts
export type ConversationLiveState = {
	readonly runId?: string;
	readonly generation?: AssistantMessage;
	readonly thinkingActive?: true;
	/** The attempt that failed and the planned retry time, with no provider error text. */
	readonly retry?: {
		readonly attempt: number;
		readonly retryAt: number;
	};
	readonly compaction?: CompactionProgress;
	readonly tools: readonly {
		readonly callId: string;
		readonly parentCallId?: string;
		readonly parentRunId?: string;
		readonly name: string;
		readonly status: "running" | "parked" | "done";
		readonly output: string;
	}[];
};
```

Referenced declarations: [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage), [`CompactionProgress`](../observations.md#symbol-compactionprogress).

## Symbol `ConversationView`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-view.ts#L99).

```ts
export type ConversationView = ConversationStateSnapshot & {
	readonly state: Readonly<Record<string, JsonValue>>;
	/** Live run progress combining process-local events with persisted store checkpoints. */
	readonly live: ConversationLiveState;
};
```

Referenced declarations: [`ConversationLiveState`](conversation-view.md#symbol-conversationlivestate), [`ConversationStateSnapshot`](../runtime/agent-runtime.md#symbol-conversationstatesnapshot), [`JsonValue`](../../kit/json.md#symbol-jsonvalue).

## Symbol `ConversationViewOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-view.ts#L168).

```ts
export type ConversationViewOptions = {
	/** Maximum number of entries in a view. Defaults to 50. */
	readonly limit?: number;
	/** Start a tail view at this size and trim back to it after overflow. Defaults to limit. */
	readonly retain?: number;
	/** Start after this entry ID. On overflow, deliver the first unread page before switching to the tail. */
	readonly after?: EntryId;
	readonly namespaces?: readonly string[];
	/** Cross-process storage revision poll interval in milliseconds; set 0 to disable polling. */
	readonly pollIntervalMs?: number;
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid).
