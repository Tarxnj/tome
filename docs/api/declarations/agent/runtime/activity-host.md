# packages/agent/src/runtime/activity-host.ts

[API index](../../../README.md)

Source: [`packages/agent/src/runtime/activity-host.ts`](../../../../../packages/agent/src/runtime/activity-host.ts).

## Symbol `ActivityHost`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/runtime/activity-host.ts#L30).

```ts
export interface ActivityHost {
	readonly store: ConversationStore;
	readonly engine?: Pick<DurableEngine, "getRun" | "cancelRun" | "waitForRun" | "taskTreeSource"> & Partial<Pick<DurableEngine, "sendSignal" | "buffersSignals" | "startRunForOwner" | "startRunForOwnerInTransaction">>;
	readonly wakeGate?: (runId: string, key: string) => Promise<void>;
	readonly gateRegistryToken?: () => string;
	readonly stream: LiveStreamSink;
	readonly models: () => Models;
	readonly registry: RegistryReader;
	readonly env: (target: EnvTarget, context: Context) => Promise<ExecutionEnv | undefined>;
	readonly settings: () => ResolvedRuntimeSettings;
	readonly now: () => number;
	readonly report: (error: unknown, info: ReportInfo, context?: Context) => void;
	readonly telemetry: TelemetryContext;
	readonly contextCache: ContextCache;
	readonly providerSessionIds: Set<string>;
	resolveAgent(conversationId: ConversationId, context?: Context): Promise<ResolvedAgent>;
	ensureProviderSessionId(conversationId: ConversationId, context?: Context): Promise<string>;
	makeHookApi(conversationId: ConversationId, runId: string, signal: AbortSignal, env: ExecutionEnv | undefined, wake?: ToolWake): HookApi;
	contextFor(actCtx: ActivityContext): Context;
	withStepSpan<T>(activityName: string, actCtx: ActivityContext, fn: (context: Context) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `store` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L31) |
| `engine` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L32) |
| `wakeGate` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L36) |
| `gateRegistryToken` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L37) |
| `stream` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L38) |
| `models` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L39) |
| `registry` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L40) |
| `env` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L41) |
| `settings` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L42) |
| `now` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L43) |
| `report` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L44) |
| `telemetry` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L45) |
| `contextCache` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L46) |
| `providerSessionIds` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L47) |
| `resolveAgent` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L48) |
| `ensureProviderSessionId` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L49) |
| `makeHookApi` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L50) |
| `contextFor` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L57) |
| `withStepSpan` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L58) |
| `close` | [Source](../../../../../packages/agent/src/runtime/activity-host.ts#L59) |

Referenced declarations: [`ActivityContext`](../../core/engine/durable-engine.md#symbol-activitycontext), [`Context`](../../core/context/index.md#symbol-context), [`ContextCache`](../agents/model-context.md#symbol-contextcache), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EnvTarget`](runtime-options.md#symbol-envtarget), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv), [`HookApi`](../extensions/hooks.md#symbol-hookapi), [`LiveStreamSink`](../stream/index.md#symbol-livestreamsink), [`Models`](../../ai/model-registry.md#symbol-models), [`RegistryReader`](../extensions/agent-extension.md#symbol-registryreader), [`ReportInfo`](runtime-options.md#symbol-reportinfo), [`ResolvedAgent`](../extensions/agent-extension.md#symbol-resolvedagent), [`ResolvedRuntimeSettings`](../agents/agent-options.md#symbol-resolvedruntimesettings), [`TelemetryContext`](../../telemetry/index.md#symbol-telemetrycontext), [`ToolWake`](../tools/tool-execution.md#symbol-toolwake).

## Symbol `CreateActivityHostOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/activity-host.ts#L77).

```ts
export type CreateActivityHostOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly store: ConversationStore;
	readonly engine?: Pick<DurableEngine, "getRun" | "cancelRun" | "waitForRun" | "taskTreeSource"> & Partial<Pick<DurableEngine, "sendSignal" | "buffersSignals" | "startRunForOwner" | "startRunForOwnerInTransaction">>;
	readonly wakeGate?: (runId: string, key: string) => Promise<void>;
	readonly stream: LiveStreamSink;
	readonly models: () => Models;
	readonly registry: RegistryReader<T>;
	readonly env?: ExecutionEnv | ((target: EnvTarget, context: Context) => ExecutionEnv | undefined | Promise<ExecutionEnv | undefined>);
	readonly settings?: () => RuntimeSettings | undefined;
	readonly now?: () => number;
	readonly report?: (error: unknown, info: ReportInfo, context?: Context) => void;
	readonly telemetry?: TelemetryContext;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EnvTarget`](runtime-options.md#symbol-envtarget), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv), [`LiveStreamSink`](../stream/index.md#symbol-livestreamsink), [`Models`](../../ai/model-registry.md#symbol-models), [`RegistryReader`](../extensions/agent-extension.md#symbol-registryreader), [`ReportInfo`](runtime-options.md#symbol-reportinfo), [`RuntimeSettings`](../agents/agent-options.md#symbol-runtimesettings), [`TelemetryContext`](../../telemetry/index.md#symbol-telemetrycontext), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `createActivityHost`

Kind: function.

[Source declaration](../../../../../packages/agent/src/runtime/activity-host.ts#L97).

```ts
export declare function createActivityHost<T extends ToolRegistration = ToolRegistration>(options: CreateActivityHostOptions<T>): ActivityHost;
```

Referenced declarations: [`ActivityHost`](activity-host.md#symbol-activityhost), [`CreateActivityHostOptions`](activity-host.md#symbol-createactivityhostoptions), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
