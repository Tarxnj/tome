# packages/agent/src/runtime/agent-runtime.ts

[API index](../../../README.md)

Source: [`packages/agent/src/runtime/agent-runtime.ts`](../../../../../packages/agent/src/runtime/agent-runtime.ts).

## Symbol `AgentRuntime`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L227).

```ts
export interface AgentRuntime<T extends ToolRegistration = ToolRegistration> {
	readonly store: ConversationStore;
	readonly engine: DurableEngine;
	readonly stream: LiveStreamSink;
	readonly registry: RegistryReader<T>;
	watchDocument(identity: DocumentIdentity, options?: DocumentWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<ObservedDocument | undefined>>>;
	watchDocuments(query?: DocumentQuery, options?: DocumentWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<readonly ObservedDocument[]>>>;
	watchTaskTree(rootRunId: string, options?: SnapshotWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<TaskTreeView>>>;
	createConversation(options?: ConversationOptions, context?: Context): Promise<Conversation<T>>;
	openConversation(id: ConversationId, context?: Context): Promise<Conversation<T> | undefined>;
	fromAgent(blueprint: AgentBlueprint<T>, options?: ConversationOptions, context?: Context): Promise<Conversation<T>>;
	run(blueprint: AgentBlueprint<T>, input: UserInput, options?: {
		readonly agent?: AgentChange;
		readonly context?: Context;
	}): Promise<PromptResult & {
		readonly conversation: Conversation<T>;
	}>;
	reloadAgent(blueprint: AgentBlueprint<T>, options?: ReloadAgentOptions, context?: Context): Promise<ReloadAgentResult>;
	spawnSubagent(spec: SubagentSpec<T>): Promise<SubagentHandle<T>>;
	runTaskGraph(nodes: readonly TaskGraphNode<T>[], options?: TaskGraphOptions): Promise<TaskGraphSnapshot>;
	listOwnedConversations(ownerRunId: string, limit?: number, cursor?: Cursor, context?: Context): Promise<Page<ConversationRecord, Cursor>>;
	listConversations(limit?: number, cursor?: Cursor, context?: Context): Promise<Page<ConversationRecord, Cursor>>;
	submission(id: SubmissionId, context?: Context): Promise<SubmissionHandle | undefined>;
	usage(context?: Context): Promise<UsageState>;
	startWorkflow<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue, A extends ActivityMap = ActivityMap>(workflow: WorkflowDefinition<I, R, A>, input: I, options?: Omit<StartWorkflowOptions, "version"> & {
		readonly version?: never;
	}): Promise<WorkflowHandle<R>>;
	startWorkflow<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(workflow: string, input: I, options?: StartWorkflowOptions): Promise<WorkflowHandle<R>>;
	startWorkflow<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue, A extends ActivityMap = ActivityMap>(workflow: WorkflowDefinition<I, R, A> | string, input: I, options?: Omit<StartWorkflowOptions, "version"> & {
		readonly version?: never;
	}): Promise<WorkflowHandle<R>>;
	workflow<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): WorkflowHandle<R>;
	sendSignal<V extends EngineJsonValue = EngineJsonValue>(runId: string, signal: string | SignalValidator<V>, key: string, payload: V, context?: Context): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	createSchedule<I extends EngineJsonValue = EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord>;
	getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule<I extends EngineJsonValue = EngineJsonValue>(scheduleId: string, patch: UpdateScheduleOptions<I>): Promise<ScheduleRecord | undefined>;
	pauseSchedule(scheduleId: string): Promise<boolean>;
	resumeSchedule(scheduleId: string): Promise<boolean>;
	deleteSchedule(scheduleId: string): Promise<boolean>;
	triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult>;
	subscribe(listener: (event: AgentStreamEvent) => void): () => void;
	close(context?: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `store` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L228) |
| `engine` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L229) |
| `stream` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L230) |
| `registry` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L231) |
| `watchDocument` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L232) |
| `watchDocuments` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L237) |
| `watchTaskTree` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L242) |
| `createConversation` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L247) |
| `openConversation` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L248) |
| `fromAgent` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L249) |
| `run` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L250) |
| `reloadAgent` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L255) |
| `spawnSubagent` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L260) |
| `runTaskGraph` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L261) |
| `listOwnedConversations` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L262) |
| `listConversations` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L268) |
| `submission` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L269) |
| `usage` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L270) |
| `startWorkflow` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L271) |
| `startWorkflow` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L271) |
| `startWorkflow` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L271) |
| `workflow` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L294) |
| `sendSignal` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L295) |
| `createSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L302) |
| `getSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L305) |
| `listSchedules` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L306) |
| `updateSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L307) |
| `pauseSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L311) |
| `resumeSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L312) |
| `deleteSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L313) |
| `triggerSchedule` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L314) |
| `subscribe` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L315) |
| `close` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L316) |

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`AgentBlueprint`](../extensions/agent-definitions.md#symbol-agentblueprint), [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`AgentStreamEvent`](../stream/agent-stream-events.md#symbol-agentstreamevent), [`Context`](../../core/context/index.md#symbol-context), [`Conversation`](agent-runtime.md#symbol-conversation), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationOptions`](agent-runtime.md#symbol-conversationoptions), [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`CreateScheduleOptions`](../../core/engine/schedules.md#symbol-createscheduleoptions), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`DocumentIdentity`](../documents/document-contracts.md#symbol-documentidentity), [`DocumentQuery`](../documents/document-contracts.md#symbol-documentquery), [`DocumentWatchOptions`](../observations.md#symbol-documentwatchoptions), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`ListSchedulesOptions`](../../core/engine/schedules.md#symbol-listschedulesoptions), [`LiveStreamSink`](../stream/index.md#symbol-livestreamsink), [`NativeWatchHandle`](../../core/watch.md#symbol-nativewatchhandle), [`ObservationFrame`](../../core/snapshots.md#symbol-observationframe), [`ObservedDocument`](../documents/pending-writes.md#symbol-observeddocument), [`Page`](../conversations/conversation-records.md#symbol-page), [`PromptResult`](agent-runtime.md#symbol-promptresult), [`RegistryReader`](../extensions/agent-extension.md#symbol-registryreader), [`ReloadAgentOptions`](agent-runtime.md#symbol-reloadagentoptions), [`ReloadAgentResult`](agent-runtime.md#symbol-reloadagentresult), [`RunId`](../../core/engine/durable-engine.md#symbol-runid), [`ScheduleRecord`](../../core/engine/schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](../../core/engine/schedules.md#symbol-scheduletriggerresult), [`SignalValidator`](../../core/engine/signal-validation.md#symbol-signalvalidator), [`SnapshotWatchOptions`](../../core/snapshots.md#symbol-snapshotwatchoptions), [`StartWorkflowOptions`](agent-runtime.md#symbol-startworkflowoptions), [`SubagentHandle`](../subagents/subagent-lifecycle.md#symbol-subagenthandle), [`SubagentSpec`](../subagents/subagent-lifecycle.md#symbol-subagentspec), [`SubmissionHandle`](agent-runtime.md#symbol-submissionhandle), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`TaskGraphNode`](../subagents/task-graph.md#symbol-taskgraphnode), [`TaskGraphOptions`](../subagents/task-graph.md#symbol-taskgraphoptions), [`TaskGraphSnapshot`](../subagents/task-graph.md#symbol-taskgraphsnapshot), [`TaskTreeView`](../observations.md#symbol-tasktreeview), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`UpdateScheduleOptions`](../../core/engine/schedules.md#symbol-updatescheduleoptions), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate), [`UserInput`](../conversations/conversation-records.md#symbol-userinput), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition), [`WorkflowHandle`](agent-runtime.md#symbol-workflowhandle).

## Symbol `Conversation`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L146).

```ts
export interface Conversation<Tool extends ToolRegistration = ToolRegistration> {
	readonly id: ConversationId;
	agent(context?: Context): Promise<ResolvedAgent>;
	configure(change: AgentChange, context?: Context): Promise<void>;
	prompt(content: UserInput, options?: {
		readonly requestId?: string;
		readonly context?: Context;
	}): Promise<PromptResult>;
	steer(content: UserInput, options?: {
		readonly requestId?: string;
		readonly context?: Context;
	}): Promise<SubmissionHandle>;
	followUp(content: UserInput, options?: {
		readonly requestId?: string;
		readonly context?: Context;
	}): Promise<SubmissionHandle>;
	submit(draft: SubmissionDraft, context?: Context): Promise<SubmissionHandle>;
	submitWithState(draft: SubmissionDraft, update: (store: SubmissionStateStore) => Promise<void>, context?: Context): Promise<SubmissionHandle>;
	compact(instructions?: string, context?: Context): Promise<RunOutcome<ContextCompactionOutput>>;
	reset(handoff?: string, context?: Context): Promise<void>;
	fork(atEntryId: EntryId, options?: Pick<ConversationOptions, "agent" | "metadata" | "ownerRunId" | "idempotencyKey">, context?: Context): Promise<Conversation<Tool>>;
	context(options?: {
		readonly at?: EntryId;
	}, context?: Context): Promise<ContextView>;
	entries(query?: Omit<EntryQuery, "conversationId">, limit?: number, cursor?: Cursor, context?: Context): Promise<Page<EntryRecord, Cursor>>;
	snapshot(options?: {
		readonly limit?: number;
		readonly after?: EntryId;
	}, context?: Context): Promise<ConversationStateSnapshot>;
	liveProgress(context?: Context): Promise<readonly StreamProgressRecord[]>;
	usage(context?: Context): Promise<UsageState>;
	getState<T extends JsonValue = JsonValue>(namespace: string, options?: {
		readonly atEntryId?: EntryId;
	}, context?: Context): Promise<T | undefined>;
	putState<T extends JsonValue = JsonValue>(namespace: string, value: T, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<void>;
	readState<T>(state: StateDefinition<T>, options?: {
		readonly atEntryId?: EntryId;
	}, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
	/** Pass the observed run ID to ignore late requests after a different run starts. */
	abort(target?: string | {
		readonly runId: string;
		readonly reason?: string;
	}, context?: Context): Promise<void>;
	waitForIdle(context?: Context): Promise<void>;
	spawnSubagent(spec: SubagentSpec<Tool>): Promise<SubagentHandle<Tool>>;
	subagents(context?: Context): Promise<readonly SubagentRecord[]>;
	runTaskGraph(nodes: readonly TaskGraphNode<Tool>[], options?: Omit<TaskGraphOptions, "parentConversation">): Promise<TaskGraphSnapshot>;
	reloadAgent(blueprint: AgentBlueprint<Tool>, options?: Pick<ReloadAgentOptions, "preserveFields">, context?: Context): Promise<ReloadAgentResult>;
	subscribe(listener: (event: AgentStreamEvent) => void): () => void;
	watch(context?: Context): NativeWatchHandle<AgentStreamEvent | undefined>;
	watchView(options?: ConversationViewOptions, context?: Context): Promise<NativeWatchHandle<ConversationView>>;
	observeView(observer: NativeObserver<ConversationView>, options?: ConversationViewOptions, context?: Context): Promise<NativeObservation<ConversationView>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L147) |
| `agent` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L148) |
| `configure` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L149) |
| `prompt` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L150) |
| `steer` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L154) |
| `followUp` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L158) |
| `submit` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L162) |
| `submitWithState` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L163) |
| `compact` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L168) |
| `reset` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L169) |
| `fork` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L170) |
| `context` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L175) |
| `entries` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L176) |
| `snapshot` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L182) |
| `liveProgress` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L186) |
| `usage` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L187) |
| `getState` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L188) |
| `putState` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L193) |
| `readState` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L199) |
| `writeState` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L200) |
| `updateState` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L201) |
| `abort` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L203) |
| `waitForIdle` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L204) |
| `spawnSubagent` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L205) |
| `subagents` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L206) |
| `runTaskGraph` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L207) |
| `reloadAgent` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L211) |
| `subscribe` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L216) |
| `watch` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L217) |
| `watchView` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L218) |
| `observeView` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L219) |

Referenced declarations: [`AgentBlueprint`](../extensions/agent-definitions.md#symbol-agentblueprint), [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`AgentStreamEvent`](../stream/agent-stream-events.md#symbol-agentstreamevent), [`Context`](../../core/context/index.md#symbol-context), [`ContextCompactionOutput`](../execution/workflow-steps.md#symbol-contextcompactionoutput), [`ContextView`](../conversations/conversation-records.md#symbol-contextview), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationOptions`](agent-runtime.md#symbol-conversationoptions), [`ConversationStateSnapshot`](agent-runtime.md#symbol-conversationstatesnapshot), [`ConversationView`](../conversations/conversation-view.md#symbol-conversationview), [`ConversationViewOptions`](../conversations/conversation-view.md#symbol-conversationviewoptions), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`NativeObservation`](../../core/observation.md#symbol-nativeobservation), [`NativeObserver`](../../core/observation.md#symbol-nativeobserver), [`NativeWatchHandle`](../../core/watch.md#symbol-nativewatchhandle), [`Page`](../conversations/conversation-records.md#symbol-page), [`PromptResult`](agent-runtime.md#symbol-promptresult), [`ReloadAgentOptions`](agent-runtime.md#symbol-reloadagentoptions), [`ReloadAgentResult`](agent-runtime.md#symbol-reloadagentresult), [`ResolvedAgent`](../extensions/agent-extension.md#symbol-resolvedagent), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`StateDefinition`](../conversations/conversation-records.md#symbol-statedefinition), [`StreamProgressRecord`](../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubagentHandle`](../subagents/subagent-lifecycle.md#symbol-subagenthandle), [`SubagentRecord`](../subagents/subagent-lifecycle.md#symbol-subagentrecord), [`SubagentSpec`](../subagents/subagent-lifecycle.md#symbol-subagentspec), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionHandle`](agent-runtime.md#symbol-submissionhandle), [`SubmissionStateStore`](../store/conversation-store.md#symbol-submissionstatestore), [`TaskGraphNode`](../subagents/task-graph.md#symbol-taskgraphnode), [`TaskGraphOptions`](../subagents/task-graph.md#symbol-taskgraphoptions), [`TaskGraphSnapshot`](../subagents/task-graph.md#symbol-taskgraphsnapshot), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate), [`UserInput`](../conversations/conversation-records.md#symbol-userinput).

## Symbol `ConversationOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L70).

```ts
export type ConversationOptions = {
	readonly agent?: AgentChange;
	readonly metadata?: JsonObject;
	readonly idempotencyKey?: string;
	readonly ownerRunId?: string;
};
```

Referenced declarations: [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject).

## Symbol `ConversationStateSnapshot`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L101).

```ts
export type ConversationStateSnapshot = ConversationSnapshot & {
	readonly conversationId: ConversationId;
	readonly hasMore: boolean;
	readonly activeRun?: ActiveRunRecord;
	readonly usage: UsageState;
};
```

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationSnapshot`](../conversations/transcript.md#symbol-conversationsnapshot), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).

## Symbol `CreateRuntimeOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L56).

```ts
export type CreateRuntimeOptions<T extends ToolRegistration = ToolRegistration> = RuntimeOptions<T> & {
	readonly agents?: readonly AgentBlueprint<NoInfer<T>>[];
	readonly workflows?: readonly WorkflowDefinition[];
	readonly activities?: ActivityMap;
	readonly store?: ConversationStore;
	readonly engine?: DurableEngine;
	readonly stream?: LiveStreamSink;
	readonly ownsStore?: boolean;
	readonly ownsEngine?: boolean;
	readonly pollIntervalMs?: number;
	readonly orphanGraceMs?: number;
};
```

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`AgentBlueprint`](../extensions/agent-definitions.md#symbol-agentblueprint), [`ConversationStore`](../store/conversation-store.md#symbol-conversationstore), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`LiveStreamSink`](../stream/index.md#symbol-livestreamsink), [`RuntimeOptions`](runtime-options.md#symbol-runtimeoptions), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `PromptResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L118).

```ts
export type PromptResult = {
	readonly submission: SettledSubmissionRecord;
	readonly answer?: AssistantMessage;
	readonly answerEntryId?: EntryId;
	readonly messages: readonly Message[];
};
```

Referenced declarations: [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`Message`](../../ai/message-types.md#symbol-message), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord).

## Symbol `ReloadAgentOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L126).

```ts
export type ReloadAgentOptions = {
	/**
	 * Conversations whose stored AgentState should be updated to match the reloaded blueprint:
	 * - `"matching"`: every conversation whose `metadata.agent === blueprint.name`.
	 * - `readonly ConversationId[]`: explicit list of conversations to update.
	 * - omitted: only hot-reload the blueprint's extensions in the registry.
	 */
	readonly conversations?: "matching" | readonly ConversationId[];
	/** Optional AgentState fields to keep from each conversation's existing config (e.g. `["cwd", "model"]`). */
	readonly preserveFields?: readonly (keyof AgentChange)[];
};
```

Referenced declarations: [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `ReloadAgentResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L139).

```ts
export type ReloadAgentResult = {
	readonly extensionsReloaded: readonly string[];
	readonly conversationsUpdated: readonly ConversationId[];
	readonly registryVersion: number;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid).

## Symbol `StartWorkflowOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L78).

```ts
export type StartWorkflowOptions = {
	readonly runId?: string;
	readonly version?: number;
	readonly concurrencyKey?: string;
	readonly trace?: TelemetryCarrier;
};
```

Referenced declarations: [`TelemetryCarrier`](../../telemetry/index.md#symbol-telemetrycarrier).

## Symbol `SubmissionHandle`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L109).

```ts
export interface SubmissionHandle {
	readonly id: SubmissionId;
	readonly runId?: string;
	status(context?: Context): Promise<SubmissionRecord>;
	wait(context?: Context): Promise<SettledSubmissionRecord>;
	abort(context?: Context): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L110) |
| `runId` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L111) |
| `status` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L112) |
| `wait` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L113) |
| `abort` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L114) |

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `WorkflowHandle`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/runtime/agent-runtime.ts#L86).

```ts
export interface WorkflowHandle<R extends EngineJsonValue = EngineJsonValue> {
	readonly runId: RunId<R>;
	readonly created: boolean;
	status(): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	result(context?: Context): Promise<RunOutcome<R>>;
	signal<V extends EngineJsonValue = EngineJsonValue>(signal: string | SignalValidator<V>, key: string, payload: V, context?: Context): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	cancel(reason?: string): Promise<"cancelled" | "settled" | "not_found">;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `runId` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L87) |
| `created` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L88) |
| `status` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L89) |
| `result` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L90) |
| `signal` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L91) |
| `cancel` | [Source](../../../../../packages/agent/src/runtime/agent-runtime.ts#L97) |

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`RunId`](../../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`SignalValidator`](../../core/engine/signal-validation.md#symbol-signalvalidator).
