# packages/agent/src/extensions/hooks.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/hooks.ts`](../../../../../packages/agent/src/extensions/hooks.ts).

## Symbol `AfterToolsDecision`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L99).

```ts
export type AfterToolsDecision = ToolControl;
```

Referenced declarations: [`ToolControl`](../tools/tool-execution.md#symbol-toolcontrol).

## Symbol `AgentHooks`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L129).

```ts
export type AgentHooks = {
	/** Choose a registered model for this request before context sizing. The prepared choice also applies to retries. */
	selectModel?(request: {
		readonly model: ModelRef;
		readonly messages: readonly Message[];
	}, api: HookApi, context: Context): HookResult<ModelRef>;
	beforeRequest?(request: {
		readonly messages: readonly Message[];
	}, api: HookApi, context: Context): HookResult<{
		readonly messages: readonly Message[];
	}>;
	beforeProviderRequest?(request: {
		readonly model: Model<Api>;
		readonly payload: unknown;
	}, api: HookApi, context: Context): HookResult<{
		readonly payload: unknown;
	}>;
	afterResponse?(message: AssistantMessage, api: HookApi, context: Context): void | Promise<void>;
	beforeTool?(call: ToolHookCall, api: HookApi, context: Context): HookResult<BeforeToolDecision>;
	afterTool?(call: ToolHookCall, result: ToolExecutionResult, api: HookApi, context: Context): HookResult<ToolExecutionResult>;
	afterTools?(results: readonly NestedToolExecutionResult[], api: HookApi, context: Context): HookResult<AfterToolsDecision>;
	onYield?(answer: AssistantMessage, api: HookApi, context: Context): HookResult<YieldDecision>;
	afterRun?(summary: RunSummary, api: HookApi, context: Context): void | Promise<void>;
	beforeCompact?(input: CompactionHookInput, api: HookApi, context: Context): HookResult<CompactionHookDecision>;
};
```

Referenced declarations: [`AfterToolsDecision`](hooks.md#symbol-aftertoolsdecision), [`Api`](../../ai/model-types.md#symbol-api), [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage), [`BeforeToolDecision`](hooks.md#symbol-beforetooldecision), [`CompactionHookDecision`](hooks.md#symbol-compactionhookdecision), [`CompactionHookInput`](hooks.md#symbol-compactionhookinput), [`Context`](../../core/context/index.md#symbol-context), [`HookApi`](hooks.md#symbol-hookapi), [`HookResult`](hooks.md#symbol-hookresult), [`Message`](../../ai/message-types.md#symbol-message), [`Model`](../../ai/model-types.md#symbol-model), [`ModelRef`](../agents/agent-options.md#symbol-modelref), [`NestedToolExecutionResult`](../tools/tool-execution.md#symbol-nestedtoolexecutionresult), [`RunSummary`](hooks.md#symbol-runsummary), [`ToolExecutionResult`](../tools/tool-execution.md#symbol-toolexecutionresult), [`ToolHookCall`](../tools/tool-execution.md#symbol-toolhookcall), [`YieldDecision`](hooks.md#symbol-yielddecision).

## Symbol `BeforeToolDecision`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L93).

```ts
export type BeforeToolDecision = {
	readonly kind: "allow";
	readonly arguments?: JsonObject;
} | {
	readonly kind: "block";
	readonly reason: string;
	readonly isError?: boolean;
} | {
	readonly kind: "sleep";
	readonly sleep: GateSleep;
};
```

Referenced declarations: [`GateSleep`](../tools/tool-execution.md#symbol-gatesleep), [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject).

## Symbol `CompactionHookDecision`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L125).

```ts
export type CompactionHookDecision = {
	readonly kind: "decline";
} | {
	readonly kind: "summary";
	readonly summary: string;
};
```

## Symbol `CompactionHookInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L116).

```ts
export type CompactionHookInput = {
	readonly reason: CompactionReason;
	readonly entries: readonly EntryRecord[];
	readonly messages: readonly Message[];
	readonly firstKept: EntryId;
	readonly instructions?: string;
};
```

Referenced declarations: [`CompactionReason`](../agents/agent-options.md#symbol-compactionreason), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `HookApi`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L51).

```ts
export type HookApi = {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly models: Models;
	readonly registry: RegistrySnapshot;
	readonly env: ExecutionEnv | undefined;
	readonly signal: AbortSignal;
	readonly wake?: ToolWake;
	/** Available at onYield, afterTools, and afterRun when the engine supports activity-owned children.
	 * Keys are scoped to the extension and boundary. Replay reuses the first child's input and result.
	 * The hook callback can replay; put durable work in the registered workflow.
	 */
	runWorkflow?<I extends EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(key: string, options: Pick<ChildRunOptions<I>, "workflow" | "version" | "input" | "concurrencyKey">): Promise<RunOutcome<R>>;
	agent(context?: Context): Promise<ResolvedAgent>;
	now(): number;
	entry(id: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	entries(query?: Omit<EntryQuery, "conversationId">, limit?: number, cursor?: Cursor, context?: Context): Promise<Page<EntryRecord, Cursor>>;
	getState<T = JsonValue>(namespace: string, context?: Context): Promise<T | undefined>;
	putState<T = JsonValue>(namespace: string, value: T, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<void>;
	readState<T>(state: StateDefinition<T>, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
};
```

Referenced declarations: [`ChildRunOptions`](../../core/engine/durable-engine.md#symbol-childrunoptions), [`Context`](../../core/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`Models`](../../ai/model-registry.md#symbol-models), [`Page`](../conversations/conversation-records.md#symbol-page), [`RegistrySnapshot`](agent-extension.md#symbol-registrysnapshot), [`ResolvedAgent`](agent-extension.md#symbol-resolvedagent), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`StateDefinition`](../conversations/conversation-records.md#symbol-statedefinition), [`ToolWake`](../tools/tool-execution.md#symbol-toolwake).

## Symbol `HookResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L90).

```ts
export type HookResult<T> = T | undefined | void | Promise<T | undefined | void>;
```

## Symbol `PromptInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L29).

```ts
export type PromptInput<T extends ToolRegistration = ToolRegistration> = {
	readonly conversationId: ConversationId;
	readonly agent: ResolvedAgent<T>;
	readonly env: ExecutionEnv | undefined;
	readonly shown: Readonly<Record<string, string>>;
	readonly getState: <V extends JsonValue = JsonValue>(namespace: string, context?: Context) => Promise<V | undefined>;
	readonly readState: <V>(state: StateDefinition<V>, context?: Context) => Promise<V>;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ExecutionEnv`](../../environments/execution-env.md#symbol-executionenv), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ResolvedAgent`](agent-extension.md#symbol-resolvedagent), [`StateDefinition`](../conversations/conversation-records.md#symbol-statedefinition), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `PromptSection`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L39).

```ts
export type PromptSection<T extends ToolRegistration = ToolRegistration> = {
	readonly key: string;
	readonly tag?: boolean;
	render(input: PromptInput<T>, context: Context): string | undefined | Promise<string | undefined>;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`PromptInput`](hooks.md#symbol-promptinput), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `RunSummary`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L105).

```ts
export type RunSummary = {
	readonly runId: string;
	readonly status: "done" | "unanswered";
	readonly firstEntryId?: EntryId;
	readonly answerEntryId?: EntryId;
	readonly reason?: string;
	readonly error?: string;
	readonly turns: number;
};
```

Referenced declarations: [`EntryId`](../conversations/record-ids.md#symbol-entryid).

## Symbol `Wrap`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L46).

```ts
export type Wrap<T extends ToolRegistration = ToolRegistration> = {
	readonly kind: "tool";
	readonly tool: string;
	wrap(tool: T): T;
} | {
	readonly kind: "section";
	readonly section: string;
	wrap(section: PromptSection<T>): PromptSection<T>;
};
```

Referenced declarations: [`PromptSection`](hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `YieldDecision`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hooks.ts#L102).

```ts
export type YieldDecision = {
	readonly continue: UserInput;
};
```

Referenced declarations: [`UserInput`](../conversations/conversation-records.md#symbol-userinput).
