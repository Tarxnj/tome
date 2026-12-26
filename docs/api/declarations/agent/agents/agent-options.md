# packages/agent/src/agents/agent-options.ts

[API index](../../../README.md)

Source: [`packages/agent/src/agents/agent-options.ts`](../../../../../packages/agent/src/agents/agent-options.ts).

## Symbol `AgentChange`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L94).

```ts
export type AgentChange = {
	readonly [K in keyof AgentState]?: AgentState[K] | null;
};
```

Referenced declarations: [`AgentState`](agent-options.md#symbol-agentstate).

## Symbol `AgentState`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L76).

```ts
export type AgentState = {
	readonly model?: ModelRef;
	readonly thinkingLevel?: ModelThinkingLevel;
	readonly instructions?: string;
	readonly cwd?: string;
	readonly maxTurns?: number;
	readonly toolExecution?: ToolExecutionMode;
	readonly steeringMode?: QueueMode;
	readonly followUpMode?: QueueMode;
	readonly afterFailedRun?: AfterFailedRun;
	readonly compaction?: CompactionSettings;
	readonly activeTools?: readonly string[];
	readonly addedTools?: readonly string[];
	readonly allowedExtensions?: readonly string[];
	readonly disabledExtensions?: readonly string[];
};
```

Referenced declarations: [`AfterFailedRun`](../conversations/conversation-records.md#symbol-afterfailedrun), [`CompactionSettings`](agent-options.md#symbol-compactionsettings), [`ModelRef`](agent-options.md#symbol-modelref), [`ModelThinkingLevel`](../../ai/providers/model-schema.md#symbol-modelthinkinglevel), [`QueueMode`](../conversations/conversation-records.md#symbol-queuemode), [`ToolExecutionMode`](agent-options.md#symbol-toolexecutionmode).

## Symbol `CompactionPolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L5).

```ts
export type CompactionPolicy = {
	readonly enabled: boolean;
	/** Leave this much context for the next turn. Summary output follows stream.maxTokens or the provider default. */
	readonly reserveTokens: number;
	readonly keepRecentTokens: number;
	readonly backgroundTokens: number;
};
```

## Symbol `CompactionReason`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L105).

```ts
export type CompactionReason = "manual" | "threshold" | "overflow";
```

## Symbol `CompactionSettings`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L14).

```ts
export type CompactionSettings = Partial<CompactionPolicy> & {
	readonly modelOverrides?: Record<string, Partial<CompactionPolicy>>;
};
```

Referenced declarations: [`CompactionPolicy`](agent-options.md#symbol-compactionpolicy).

## Symbol `ConversationRetryPolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L19).

```ts
export type ConversationRetryPolicy = {
	readonly enabled: boolean;
	readonly maxRetries: number;
	readonly baseDelayMs: number;
	readonly maxDelayMs: number;
};
```

## Symbol `ConversationStreamOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L27).

```ts
export type ConversationStreamOptions = Omit<SimpleStreamOptions, "signal" | "sessionId" | "telemetry" | "onPayload" | "reasoning">;
```

Referenced declarations: [`SimpleStreamOptions`](../../ai/provider-options.md#symbol-simplestreamoptions).

## Symbol `InterruptedModelStreamPolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L33).

```ts
export type InterruptedModelStreamPolicy = "commit_partial" | "commit_and_retry" | "retry";
```

## Symbol `ModelRef`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L99).

```ts
export type ModelRef = {
	readonly provider: string;
	readonly modelId: string;
};
```

## Symbol `ProgressPolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L36).

```ts
export type ProgressPolicy = {
	readonly outputIntervalMs: number;
	/** Throttle interval in ms for persisting streamed partial model output. Defaults to outputIntervalMs (100ms). */
	readonly partialIntervalMs?: number;
	/** Persist batched model and tool streaming progress to the store every interval. Defaults to true. */
	readonly persist?: boolean;
	/**
	 * Recovery behavior when a model call was interrupted after streaming partial content:
	 * - "commit_and_retry" (default): commit the persisted partial assistant message marked stopReason "aborted", then schedule a retry if retries remain.
	 * - "commit_partial": commit the persisted partial assistant message marked stopReason "aborted" without re-billing or retrying.
	 * - "retry": discard persisted partial text and run the model call again from scratch.
	 */
	readonly interruptedModelStream?: InterruptedModelStreamPolicy;
};
```

Referenced declarations: [`InterruptedModelStreamPolicy`](agent-options.md#symbol-interruptedmodelstreampolicy).

## Symbol `ResolvedRuntimeSettings`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L64).

```ts
export type ResolvedRuntimeSettings = {
	readonly retry: ConversationRetryPolicy;
	readonly compaction: CompactionPolicy & {
		readonly modelOverrides: Record<string, Partial<CompactionPolicy>>;
	};
	readonly stream: ConversationStreamOptions;
	readonly progress: Required<ProgressPolicy>;
	readonly steeringMode: QueueMode;
	readonly followUpMode: QueueMode;
	readonly afterFailedRun: AfterFailedRun;
	readonly toolExecution: ToolExecutionMode;
};
```

Referenced declarations: [`AfterFailedRun`](../conversations/conversation-records.md#symbol-afterfailedrun), [`CompactionPolicy`](agent-options.md#symbol-compactionpolicy), [`ConversationRetryPolicy`](agent-options.md#symbol-conversationretrypolicy), [`ConversationStreamOptions`](agent-options.md#symbol-conversationstreamoptions), [`ProgressPolicy`](agent-options.md#symbol-progresspolicy), [`QueueMode`](../conversations/conversation-records.md#symbol-queuemode), [`ToolExecutionMode`](agent-options.md#symbol-toolexecutionmode).

## Symbol `RuntimeSettings`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L52).

```ts
export type RuntimeSettings = {
	readonly retry?: Partial<ConversationRetryPolicy>;
	readonly compaction?: CompactionSettings;
	readonly stream?: ConversationStreamOptions;
	readonly progress?: Partial<ProgressPolicy>;
	readonly steeringMode?: QueueMode;
	readonly followUpMode?: QueueMode;
	readonly afterFailedRun?: AfterFailedRun;
	readonly toolExecution?: ToolExecutionMode;
};
```

Referenced declarations: [`AfterFailedRun`](../conversations/conversation-records.md#symbol-afterfailedrun), [`CompactionSettings`](agent-options.md#symbol-compactionsettings), [`ConversationRetryPolicy`](agent-options.md#symbol-conversationretrypolicy), [`ConversationStreamOptions`](agent-options.md#symbol-conversationstreamoptions), [`ProgressPolicy`](agent-options.md#symbol-progresspolicy), [`QueueMode`](../conversations/conversation-records.md#symbol-queuemode), [`ToolExecutionMode`](agent-options.md#symbol-toolexecutionmode).

## Symbol `ToolExecutionMode`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/agent-options.ts#L102).

```ts
export type ToolExecutionMode = "parallel" | "sequential";
```
