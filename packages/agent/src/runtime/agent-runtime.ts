import type { AssistantMessage, Message } from "@tome/ai";
import type { Context } from "@tome/spine/context";
import type { JsonValue, JsonObject } from "@tome/spine/json";
import type { NativeObservation, NativeObserver } from "@tome/spine/observer";
import type { ObservationFrame, SnapshotWatchOptions } from "@tome/spine/state";
import type { NativeWatchHandle } from "@tome/spine/watch";
import type { DocumentIdentity, DocumentQuery } from "../documents/document-contracts.ts";
import type { DocumentWatchOptions, ObservedDocument, TaskTreeView, TaskGraphView } from "../observations.ts";
import type { TelemetryCarrier } from "@tome/telemetry";
import type { ConversationView, ConversationViewOptions } from "../conversations/conversation-view.ts";
import type { ConversationSnapshot } from "../conversations/transcript.ts";
import type {
	ActivityMap,
	CreateScheduleOptions,
	DurableEngine,
	EngineJsonValue,
	ListSchedulesOptions,
	RunId,
	RunOutcome,
	ScheduleRecord,
	ScheduleTriggerResult,
	SignalValidator,
	UpdateScheduleOptions,
	WorkflowDefinition,
} from "@tome/core/engine";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { SubagentHandle, SubagentRecord, SubagentSpec } from "../subagents/subagent-lifecycle.ts";
import type { TaskGraphNode, TaskGraphOptions, TaskGraphSnapshot } from "../subagents/task-graph.ts";
import type { ConversationStore, SubmissionStateStore } from "../store/conversation-store.ts";
import type { LiveStreamSink } from "../stream/index.ts";
import type {
	ActiveRunRecord,
	ContextView,
	ConversationRecord,
	Cursor,
	EntryQuery,
	EntryRecord,
	ForkStatePolicy,
	Page,
	SettledSubmissionRecord,
	StateDefinition,
	StreamProgressRecord,
	SubmissionDraft,
	SubmissionRecord,
	UsageState,
	UserInput,
} from "../conversations/conversation-records.ts";
import type { AgentChange } from "../agents/agent-options.ts";
import type { AgentStreamEvent } from "../stream/agent-stream-events.ts";
import type { ConversationId, EntryId, SubmissionId } from "../conversations/record-ids.ts";
import type { RegistryReader, ResolvedAgent } from "../extensions/agent-extension.ts";
import type { RuntimeOptions } from "./runtime-options.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import type { ContextCompactionOutput } from "../workflows/index.ts";

/** Supply models and optional agents, jobs, storage and execution. Use the ownership flags to control shutdown of shared dependencies. */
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

/** Initial agent overrides, metadata and optional workflow ownership. Reuse an idempotency key to retry creation. */
export type ConversationOptions = {
	readonly agent?: AgentChange;
	readonly metadata?: JsonObject;
	readonly idempotencyKey?: string;
	readonly ownerRunId?: string;
};

/** Run identity, version selection and scheduling hints for work started through the runtime. */
export type StartWorkflowOptions = {
	readonly runId?: string;
	readonly version?: number;
	readonly concurrencyKey?: string;
	readonly trace?: TelemetryCarrier;
};

/** Inspect, signal, cancel or await one run. The handle carries the result type of the original definition. */
export interface WorkflowHandle<R extends EngineJsonValue = EngineJsonValue> {
	readonly runId: RunId<R>;
	readonly created: boolean;
	status(): Promise<{ readonly status: "running" } | RunOutcome<R> | undefined>;
	result(context?: Context): Promise<RunOutcome<R>>;
	signal<V extends EngineJsonValue = EngineJsonValue>(
		signal: string | SignalValidator<V>,
		key: string,
		payload: V,
		context?: Context,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	cancel(reason?: string): Promise<"cancelled" | "settled" | "not_found">;
}

/** Transcript and usage information captured for one conversation. */
export type ConversationStateSnapshot = ConversationSnapshot & {
	readonly conversationId: ConversationId;
	readonly hasMore: boolean;
	readonly activeRun?: ActiveRunRecord;
	readonly usage: UsageState;
};

/** Track an accepted request independently from the run that eventually processes it. */
export interface SubmissionHandle {
	readonly id: SubmissionId;
	readonly runId?: string;
	status(context?: Context): Promise<SubmissionRecord>;
	wait(context?: Context): Promise<SettledSubmissionRecord>;
	abort(context?: Context): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
}

/** The settled submission and messages. An unanswered submission can have no assistant message. */
export type PromptResult = {
	readonly submission: SettledSubmissionRecord;
	readonly answer?: AssistantMessage;
	readonly answerEntryId?: EntryId;
	readonly messages: readonly Message[];
};

/** Choose which stored conversations follow a new blueprint and which local fields survive the update. */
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

/** The changed extensions, updated conversation IDs and resulting registry version. */
export type ReloadAgentResult = {
	readonly extensionsReloaded: readonly string[];
	readonly conversationsUpdated: readonly ConversationId[];
	readonly registryVersion: number;
};

/** A handle to a stored conversation. Reopen the same ID to continue after closing a client. */
export interface Conversation<Tool extends ToolRegistration = ToolRegistration> {
	readonly id: ConversationId;
	agent(context?: Context): Promise<ResolvedAgent>;
	configure(change: AgentChange, context?: Context): Promise<void>;
	prompt(
		content: UserInput,
		options?: { readonly requestId?: string; readonly context?: Context },
	): Promise<PromptResult>;
	steer(
		content: UserInput,
		options?: { readonly requestId?: string; readonly context?: Context },
	): Promise<SubmissionHandle>;
	followUp(
		content: UserInput,
		options?: { readonly requestId?: string; readonly context?: Context },
	): Promise<SubmissionHandle>;
	submit(draft: SubmissionDraft, context?: Context): Promise<SubmissionHandle>;
	submitWithState(
		draft: SubmissionDraft,
		update: (store: SubmissionStateStore) => Promise<void>,
		context?: Context,
	): Promise<SubmissionHandle>;
	compact(instructions?: string, context?: Context): Promise<RunOutcome<ContextCompactionOutput>>;
	reset(handoff?: string, context?: Context): Promise<void>;
	fork(
		atEntryId: EntryId,
		options?: Pick<ConversationOptions, "agent" | "metadata" | "ownerRunId" | "idempotencyKey">,
		context?: Context,
	): Promise<Conversation<Tool>>;
	context(options?: { readonly at?: EntryId }, context?: Context): Promise<ContextView>;
	entries(
		query?: Omit<EntryQuery, "conversationId">,
		limit?: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<EntryRecord, Cursor>>;
	snapshot(
		options?: { readonly limit?: number; readonly after?: EntryId },
		context?: Context,
	): Promise<ConversationStateSnapshot>;
	liveProgress(context?: Context): Promise<readonly StreamProgressRecord[]>;
	usage(context?: Context): Promise<UsageState>;
	getState<T extends JsonValue = JsonValue>(
		namespace: string,
		options?: { readonly atEntryId?: EntryId },
		context?: Context,
	): Promise<T | undefined>;
	putState<T extends JsonValue = JsonValue>(
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy },
		context?: Context,
	): Promise<void>;
	readState<T>(state: StateDefinition<T>, options?: { readonly atEntryId?: EntryId }, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
	/** Use `abort({ runId })` to stop only that run. A string is a reason for stopping the current run. */
	abort(target?: string | { readonly runId: string; readonly reason?: string }, context?: Context): Promise<void>;
	waitForIdle(context?: Context): Promise<void>;
	spawnSubagent(spec: SubagentSpec<Tool>): Promise<SubagentHandle<Tool>>;
	subagents(context?: Context): Promise<readonly SubagentRecord[]>;
	runTaskGraph(
		nodes: readonly TaskGraphNode<Tool>[],
		options?: Omit<TaskGraphOptions, "parentConversation">,
	): Promise<TaskGraphSnapshot>;
	reloadAgent(
		blueprint: AgentBlueprint<Tool>,
		options?: Pick<ReloadAgentOptions, "preserveFields">,
		context?: Context,
	): Promise<ReloadAgentResult>;
	subscribe(listener: (event: AgentStreamEvent) => void): () => void;
	watch(context?: Context): NativeWatchHandle<AgentStreamEvent | undefined>;
	watchView(options?: ConversationViewOptions, context?: Context): Promise<NativeWatchHandle<ConversationView>>;
	observeView(
		observer: NativeObserver<ConversationView>,
		options?: ConversationViewOptions,
		context?: Context,
	): Promise<NativeObservation<ConversationView>>;
}

/** The application entry point for conversations, workflows and their shared store. Close it when the host stops. */
export interface AgentRuntime<T extends ToolRegistration = ToolRegistration> {
	readonly store: ConversationStore;
	readonly engine: DurableEngine;
	readonly stream: LiveStreamSink;
	readonly registry: RegistryReader<T>;
	watchDocument(
		identity: DocumentIdentity,
		options?: DocumentWatchOptions,
		context?: Context,
	): Promise<NativeWatchHandle<ObservationFrame<ObservedDocument | undefined>>>;
	watchDocuments(
		query?: DocumentQuery,
		options?: DocumentWatchOptions,
		context?: Context,
	): Promise<NativeWatchHandle<ObservationFrame<readonly ObservedDocument[]>>>;
	taskGraph(context?: Context): Promise<TaskGraphView>;
	watchTaskGraph(
		options?: SnapshotWatchOptions,
		context?: Context,
	): Promise<NativeWatchHandle<ObservationFrame<TaskGraphView>>>;
	watchTaskTree(
		rootRunId: string,
		options?: SnapshotWatchOptions,
		context?: Context,
	): Promise<NativeWatchHandle<ObservationFrame<TaskTreeView>>>;
	createConversation(options?: ConversationOptions, context?: Context): Promise<Conversation<T>>;
	openConversation(id: ConversationId, context?: Context): Promise<Conversation<T> | undefined>;
	fromAgent(blueprint: AgentBlueprint<T>, options?: ConversationOptions, context?: Context): Promise<Conversation<T>>;
	run(
		blueprint: AgentBlueprint<T>,
		input: UserInput,
		options?: { readonly agent?: AgentChange; readonly context?: Context },
	): Promise<PromptResult & { readonly conversation: Conversation<T> }>;
	reloadAgent(
		blueprint: AgentBlueprint<T>,
		options?: ReloadAgentOptions,
		context?: Context,
	): Promise<ReloadAgentResult>;
	spawnSubagent(spec: SubagentSpec<T>): Promise<SubagentHandle<T>>;
	runTaskGraph(nodes: readonly TaskGraphNode<T>[], options?: TaskGraphOptions): Promise<TaskGraphSnapshot>;
	listOwnedConversations(
		ownerRunId: string,
		limit?: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<ConversationRecord, Cursor>>;
	listConversations(limit?: number, cursor?: Cursor, context?: Context): Promise<Page<ConversationRecord, Cursor>>;
	submission(id: SubmissionId, context?: Context): Promise<SubmissionHandle | undefined>;
	usage(context?: Context): Promise<UsageState>;
	startWorkflow<
		I extends EngineJsonValue = EngineJsonValue,
		R extends EngineJsonValue = EngineJsonValue,
		A extends ActivityMap = ActivityMap,
	>(
		workflow: WorkflowDefinition<I, R, A>,
		input: I,
		options?: Omit<StartWorkflowOptions, "version"> & { readonly version?: never },
	): Promise<WorkflowHandle<R>>;
	startWorkflow<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(
		workflow: string,
		input: I,
		options?: StartWorkflowOptions,
	): Promise<WorkflowHandle<R>>;
	startWorkflow<
		I extends EngineJsonValue = EngineJsonValue,
		R extends EngineJsonValue = EngineJsonValue,
		A extends ActivityMap = ActivityMap,
	>(
		workflow: WorkflowDefinition<I, R, A> | string,
		input: I,
		options?: Omit<StartWorkflowOptions, "version"> & { readonly version?: never },
	): Promise<WorkflowHandle<R>>;
	workflow<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): WorkflowHandle<R>;
	sendSignal<V extends EngineJsonValue = EngineJsonValue>(
		runId: string,
		signal: string | SignalValidator<V>,
		key: string,
		payload: V,
		context?: Context,
	): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	createSchedule<I extends EngineJsonValue = EngineJsonValue>(
		options: CreateScheduleOptions<I>,
	): Promise<ScheduleRecord>;
	getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule<I extends EngineJsonValue = EngineJsonValue>(
		scheduleId: string,
		patch: UpdateScheduleOptions<I>,
	): Promise<ScheduleRecord | undefined>;
	pauseSchedule(scheduleId: string): Promise<boolean>;
	resumeSchedule(scheduleId: string): Promise<boolean>;
	deleteSchedule(scheduleId: string): Promise<boolean>;
	triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult>;
	subscribe(listener: (event: AgentStreamEvent) => void): () => void;
	close(context?: Context): Promise<void>;
}
