# packages/agent/src/tools/tool-execution.ts

[API index](../../../README.md)

Source: [`packages/agent/src/tools/tool-execution.ts`](../../../../../packages/agent/src/tools/tool-execution.ts).

## Symbol `GateSleep`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L107).

```ts
export type GateSleep = {
	readonly until?: number;
	readonly signals?: readonly ToolSignalSubscription[];
};
```

Referenced declarations: [`ToolSignalSubscription`](tool-execution.md#symbol-toolsignalsubscription).

## Symbol `MemoValue`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L117).

```ts
type MemoValue<T> = T extends null | boolean | number | string ? T : [T] extends [JsonValue] ? T : T extends (...args: never[]) => unknown ? never : T extends object ? {
	[K in keyof T]: MemoValue<T[K]>;
} : never;
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue).

## Symbol `NestedCallOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L46).

```ts
export type NestedCallOptions = {
	readonly key?: string;
	readonly progress?: boolean;
	/** Resolve the member inside this group of tools. */
	readonly namespace?: string;
};
```

## Symbol `NestedToolCall`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L65).

```ts
export type NestedToolCall = {
	readonly callId: string;
	result(context?: Context): Promise<NestedToolExecutionResult>;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`NestedToolExecutionResult`](tool-execution.md#symbol-nestedtoolexecutionresult).

## Symbol `NestedToolExecutionResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L54).

```ts
export type NestedToolExecutionResult = ToolExecutionResult & {
	/** Small display metadata from the tool's approved arguments, independent of output and details. */
	readonly subject?: JsonObject;
	readonly structured?: boolean;
	readonly callId: string;
	readonly isError: boolean;
	readonly diagnostics: readonly ToolDiagnostic[];
	readonly durationMs: number;
};
```

Referenced declarations: [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`ToolDiagnostic`](tool-execution.md#symbol-tooldiagnostic), [`ToolExecutionResult`](tool-execution.md#symbol-toolexecutionresult).

## Symbol `ToolArgs`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L205).

```ts
export type ToolArgs<P extends object> = P extends TSchema ? Static<P> : P;
```

## Symbol `ToolControl`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L27).

```ts
export type ToolControl = {
	readonly addTools?: readonly string[];
	readonly terminate?: boolean;
	readonly handoff?: string;
};
```

## Symbol `ToolDiagnostic`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L20).

```ts
export type ToolDiagnostic = {
	readonly severity: "info" | "warn" | "error";
	readonly message: string;
	readonly code?: string;
};
```

## Symbol `ToolExecutionApi`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L128).

```ts
export type ToolExecutionApi<D = unknown, C = unknown> = {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly callId: string;
	readonly signal: AbortSignal;
	readonly models: Models;
	readonly registry: RegistrySnapshot;
	readonly env: ExecutionEnv | undefined;
	readonly outputWindow: ShellOutputWindow | undefined;
	readonly checkpoint?: C;
	readonly wake?: ToolWake;
	agent(context?: Context): Promise<ResolvedAgent>;
	now(): number;
	entry(id: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	entries(query?: Omit<EntryQuery, "conversationId">, limit?: number, cursor?: Cursor, context?: Context): Promise<Page<EntryRecord, Cursor>>;
	/** Available when the engine supports activity-owned children.
	 * Keys are scoped to this tool call. Replay reuses the first child's input and result.
	 */
	runWorkflow?<I extends EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(key: string, options: Pick<ChildRunOptions<I>, "workflow" | "version" | "input" | "concurrencyKey">): Promise<RunOutcome<R>>;
	output(chunk: string | Uint8Array, skipped?: ShellOutputSkip): void;
	retainedOutput(): {
		readonly text: string;
		readonly truncated: boolean;
		readonly droppedBytes: number;
		readonly droppedLines: number;
	};
	diagnostic(diagnostic: ToolDiagnostic): void;
	details(value: D): void;
	getState<T = JsonValue>(namespace: string, context?: Context): Promise<T | undefined>;
	putState<T = JsonValue>(namespace: string, value: T, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<void>;
	readState<T>(state: StateDefinition<T>, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
	getMemo<T = JsonValue>(key: string, context?: Context): Promise<T | undefined>;
	putMemo<T = JsonValue>(key: string, value: T & MemoValue<T>, options?: {
		readonly ifAbsent?: boolean;
	}, context?: Context): Promise<T>;
	updateStateWithMemo?<T = JsonValue, M = JsonValue>(namespace: string, updater: (current: T | undefined) => (T & MemoValue<T>) | undefined, memo: {
		readonly key: string;
		readonly value: M & MemoValue<M>;
	}, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<{
		readonly value: T | undefined;
		readonly memo: M;
		readonly created: boolean;
	}>;
	/** Returns child run IDs only while all named calls are durably waiting. */
	suspendedNestedRunIds?(keys: readonly string[]): Promise<string[] | undefined>;
	executeTool(name: string, args: JsonObject, context: Context, options: NestedCallOptions & {
		readonly wait: false;
	}): Promise<NestedToolCall>;
	executeTool(name: string, args: JsonObject, context: Context, options?: NestedCallOptions & {
		readonly wait?: true;
	}): Promise<NestedToolExecutionResult>;
};
```

Referenced declarations: [`ChildRunOptions`](../../core/engine/durable-engine.md#symbol-childrunoptions), [`Context`](../../core/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`MemoValue`](tool-execution.md#symbol-memovalue), [`Models`](../../ai/model-registry.md#symbol-models), [`NestedCallOptions`](tool-execution.md#symbol-nestedcalloptions), [`NestedToolCall`](tool-execution.md#symbol-nestedtoolcall), [`NestedToolExecutionResult`](tool-execution.md#symbol-nestedtoolexecutionresult), [`Page`](../conversations/conversation-records.md#symbol-page), [`RegistrySnapshot`](../extensions/agent-extension.md#symbol-registrysnapshot), [`ResolvedAgent`](../extensions/agent-extension.md#symbol-resolvedagent), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`ShellOutputSkip`](../../environments/shell.md#symbol-shelloutputskip), [`ShellOutputWindow`](../../environments/shell.md#symbol-shelloutputwindow), [`StateDefinition`](../conversations/conversation-records.md#symbol-statedefinition), [`ToolDiagnostic`](tool-execution.md#symbol-tooldiagnostic), [`ToolWake`](tool-execution.md#symbol-toolwake).

## Symbol `ToolExecutionResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L34).

```ts
export type ToolExecutionResult<D = JsonValue, Output = JsonValue> = {
	readonly kind?: never;
	readonly output?: ToolResultMessage["content"];
	readonly structuredOutput?: Output & JsonValue;
	readonly isError?: boolean;
	readonly details?: D;
	readonly diagnostics?: readonly ToolDiagnostic[];
	readonly usage?: Usage;
	readonly control?: ToolControl;
};
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolControl`](tool-execution.md#symbol-toolcontrol), [`ToolDiagnostic`](tool-execution.md#symbol-tooldiagnostic), [`ToolResultMessage`](../../ai/message-types.md#symbol-toolresultmessage), [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `ToolHookCall`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L113).

```ts
export type ToolHookCall = ToolCall & {
	readonly parent?: {
		readonly runId: string;
		readonly callId: string;
	};
};
```

Referenced declarations: [`ToolCall`](../../ai/message-types.md#symbol-toolcall).

## Symbol `ToolNamespace`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L238).

```ts
export type ToolNamespace = {
	/** A connection is in progress. Wait for registry updates for up to one minute. */
	readonly pending?: boolean;
	readonly name: string;
	readonly description: string;
	readonly instructions?: string;
};
```

## Symbol `ToolPark`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L74).

```ts
export type ToolPark<C = JsonValue> = {
	readonly kind: "sleep";
	readonly until?: number;
	readonly signals?: readonly ToolSignalSubscription[];
	readonly checkpoint?: C;
} | {
	readonly kind: "wait";
	/** Absolute deadline for an any-child wait. */
	readonly until?: number;
	readonly runIds: readonly string[];
	readonly policy?: "allSettled" | "any" | "failFast";
	/** Cancel and drain the other named runs after the first failure or winning result. Defaults to observing them. */
	readonly cancelRemaining?: boolean;
	readonly checkpoint?: C;
};
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolSignalSubscription`](tool-execution.md#symbol-toolsignalsubscription).

## Symbol `ToolRegistration`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L208).

```ts
export type ToolRegistration<P extends object = object, D = unknown, C = unknown, Schema extends TSchema = TSchema> = Tool<P> & {
	/** A retry after interruption requires "safe" both at first execution and at recovery. Defaults to "unsafe". */
	readonly replay?: "safe" | "unsafe";
	readonly namespace?: ToolNamespace;
	readonly executionMode?: ToolExecutionMode;
	readonly prepareArguments?: (args: unknown) => unknown;
	/** Pure, synchronous projection for nested calls only. Return at most 1,024 compact JSON characters. */
	subject?(args: Readonly<ToolArgs<P>>): JsonObject;
	readonly structuredOutputSchema?: Schema;
	readonly callers?: readonly ("model" | "tools")[];
	readonly deferred?: true;
	readonly outputLimits?: {
		readonly maxBytes?: number;
		readonly maxLines?: number;
		readonly retain?: "head" | "tail";
	};
	execute(args: ToolArgs<P>, api: ToolExecutionApi<D, C>, context: Context): Promise<ToolExecutionResult<D, NoInfer<Static<Schema>>> | ToolPark<C>>;
	cancel?(args: ToolArgs<P>, api: ToolExecutionApi<D, C>, context: Context): Promise<void>;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`Tool`](../../ai/message-types.md#symbol-tool), [`ToolArgs`](tool-execution.md#symbol-toolargs), [`ToolExecutionApi`](tool-execution.md#symbol-toolexecutionapi), [`ToolExecutionMode`](../agents/agent-options.md#symbol-toolexecutionmode), [`ToolExecutionResult`](tool-execution.md#symbol-toolexecutionresult), [`ToolNamespace`](tool-execution.md#symbol-toolnamespace), [`ToolPark`](tool-execution.md#symbol-toolpark).

## Symbol `ToolSignalSubscription`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L71).

```ts
export type ToolSignalSubscription = SignalSubscription;
```

Referenced declarations: [`SignalSubscription`](../../core/engine/durable-engine.md#symbol-signalsubscription).

## Symbol `ToolWake`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-execution.ts#L93).

```ts
export type ToolWake = {
	readonly kind: "signal";
	readonly signal: string;
	readonly key: string;
	readonly value: JsonValue;
} | {
	readonly kind: "timeout";
} | {
	readonly kind: "children";
	readonly outcomes: readonly {
		readonly runId: string;
		readonly status: string;
		readonly value?: JsonValue;
		readonly error?: string;
	}[];
};
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue).
