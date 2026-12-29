# packages/agent/src/runtime/runtime-options.ts

[API index](../../../README.md)

Source: [`packages/agent/src/runtime/runtime-options.ts`](../../../../../packages/agent/src/runtime/runtime-options.ts).

## Symbol `EnvTarget`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/runtime-options.ts#L19).

```ts
export type EnvTarget = {
	readonly conversationId: ConversationId;
	readonly agent: ResolvedAgent;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ResolvedAgent`](../extensions/agent-extension.md#symbol-resolvedagent).

## Symbol `ReportInfo`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/runtime-options.ts#L12).

```ts
export type ReportInfo = {
	readonly kind: "host_error";
	readonly callback: string;
} | {
	readonly kind: "extension_error";
	readonly extension?: string;
	readonly hook?: string;
} | {
	readonly kind: "listener_error";
} | {
	readonly kind: "run_error";
	readonly runId: string;
	readonly conversationId: ConversationId;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `RuntimeOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/runtime-options.ts#L25).

```ts
export type RuntimeOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly models: Models | (() => Models);
	readonly registry?: RegistryReader<T>;
	/** Return a promise only while selected tools are restoring. After it settles the runtime reads fresh agent settings and registry entries. */
	readonly prepareTools?: (activeTools: readonly string[]) => Promise<void> | undefined;
	readonly extensions?: readonly Extension<T>[];
	readonly env?: ExecutionEnv | ((target: EnvTarget, context: Context) => ExecutionEnv | undefined | Promise<ExecutionEnv | undefined>);
	readonly settings?: RuntimeSettings | (() => RuntimeSettings | undefined);
	readonly identity?: ClientIdentity;
	readonly telemetry?: TelemetryContext;
	/** Observe a prepared prompt. A failed observer is reported and never retries the model call. */
	readonly onPrompt?: (observation: PromptObservation) => void | Promise<void>;
	readonly onReport?: (error: unknown, info: ReportInfo, context?: Context) => void;
	readonly now?: () => number;
	readonly trace?: TelemetryCarrier;
};
```

Referenced declarations: [`ClientIdentity`](../../ai/utils/client-identity.md#symbol-clientidentity), [`Context`](../../kit/context/index.md#symbol-context), [`EnvTarget`](runtime-options.md#symbol-envtarget), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv), [`Extension`](../extensions/agent-extension.md#symbol-extension), [`Models`](../../ai/model-registry.md#symbol-models), [`PromptObservation`](../agents/prompt-inspection.md#symbol-promptobservation), [`RegistryReader`](../extensions/agent-extension.md#symbol-registryreader), [`ReportInfo`](runtime-options.md#symbol-reportinfo), [`RuntimeSettings`](../agents/agent-options.md#symbol-runtimesettings), [`TelemetryCarrier`](../../telemetry/index.md#symbol-telemetrycarrier), [`TelemetryContext`](../../telemetry/index.md#symbol-telemetrycontext), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
