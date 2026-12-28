# packages/agent/src/agents/resolve-agent.ts

[API index](../../../README.md)

Source: [`packages/agent/src/agents/resolve-agent.ts`](../../../../../packages/agent/src/agents/resolve-agent.ts).

## Symbol `AGENT_STATE_NS`

Kind: value.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L20).

```ts
declare const AGENT_STATE_NS = "tome.agent";
```

## Symbol `DEFAULT_SETTINGS`

Kind: value.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L26).

```ts
declare const DEFAULT_SETTINGS: ResolvedRuntimeSettings;
```

Referenced declarations: [`ResolvedRuntimeSettings`](agent-options.md#symbol-resolvedruntimesettings).

## Symbol `PROVIDER_STATE_NS`

Kind: value.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L22).

```ts
declare const PROVIDER_STATE_NS = "tome.provider";
```

## Symbol `addToolsToAgent`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L153).

```ts
export declare function addToolsToAgent(store: ConversationStore, conversationId: ConversationId, names: readonly string[], options?: {
	readonly idempotencyKey?: string;
}, context?: Context): Promise<void>;
```

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore).

## Symbol `applyAgentChange`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L119).

```ts
export declare function applyAgentChange(current: AgentState, change: AgentChange): AgentState;
```

Referenced declarations: [`AgentChange`](agent-options.md#symbol-agentchange), [`AgentState`](agent-options.md#symbol-agentstate).

## Symbol `compactionPolicy`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L316).

```ts
export declare function compactionPolicy(settings: ResolvedRuntimeSettings, model: ModelRef, conversation?: CompactionSettings): CompactionPolicy;
```

Referenced declarations: [`CompactionPolicy`](agent-options.md#symbol-compactionpolicy), [`CompactionSettings`](agent-options.md#symbol-compactionsettings), [`ModelRef`](agent-options.md#symbol-modelref), [`ResolvedRuntimeSettings`](agent-options.md#symbol-resolvedruntimesettings).

## Symbol `configureAgent`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L130).

```ts
export declare function configureAgent(store: Pick<ConversationStore, "updateState">, conversationId: ConversationId, change: AgentChange, options?: {
	readonly idempotencyKey?: string;
}, context?: Context): Promise<AgentState>;
```

Referenced declarations: [`AgentChange`](agent-options.md#symbol-agentchange), [`AgentState`](agent-options.md#symbol-agentstate), [`Context`](../../spine/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore).

## Symbol `resolveAgent`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L212).

```ts
export declare function resolveAgent<T extends ToolRegistration = ToolRegistration>(state: AgentState, snapshot: RegistrySnapshot<T>, report?: (error: unknown, extension: string) => void): ResolvedAgent<T>;
```

Referenced declarations: [`AgentState`](agent-options.md#symbol-agentstate), [`RegistrySnapshot`](../extensions/agent-extension.md#symbol-registrysnapshot), [`ResolvedAgent`](../extensions/agent-extension.md#symbol-resolvedagent), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `resolveSettings`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/resolve-agent.ts#L54).

```ts
export declare function resolveSettings(override?: RuntimeSettings, contextWindow?: number): ResolvedRuntimeSettings;
```

Referenced declarations: [`ResolvedRuntimeSettings`](agent-options.md#symbol-resolvedruntimesettings), [`RuntimeSettings`](agent-options.md#symbol-runtimesettings).
