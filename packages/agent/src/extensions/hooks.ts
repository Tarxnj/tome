import type { Api, AssistantMessage, Message, Model, Models } from "@tome/ai";
import type { Context } from "@tome/spine/context";
import type { ChildRunOptions, EngineJsonValue, RunOutcome } from "@tome/core/engine";
import type { JsonValue } from "@tome/spine/json";
import type { ExecutionEnv } from "@tome/environments";
import type {
	EntryQuery,
	EntryRecord,
	StateDefinition,
	Cursor,
	ForkStatePolicy,
	Page,
	UserInput,
} from "../conversations/conversation-records.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { CompactionReason, ModelRef } from "../agents/agent-options.ts";
import type {
	ToolControl,
	ToolExecutionResult,
	NestedToolExecutionResult,
	ToolWake,
	GateSleep,
	ToolHookCall,
	ToolRegistration,
} from "../tools/tool-execution.ts";
import type { RegistrySnapshot, ResolvedAgent } from "./agent-extension.ts";

/** Context passed to a prompt renderer for the current agent. */
export type PromptInput<T extends ToolRegistration = ToolRegistration> = {
	readonly conversationId: ConversationId;
	readonly agent: ResolvedAgent<T>;
	readonly env: ExecutionEnv | undefined;
	readonly shown: Readonly<Record<string, string>>;
	readonly getState: <V extends JsonValue = JsonValue>(namespace: string, context?: Context) => Promise<V | undefined>;
	readonly readState: <V>(state: StateDefinition<V>, context?: Context) => Promise<V>;
};

/** A keyed piece of the system prompt that can change independently between turns. */
export type PromptSection<T extends ToolRegistration = ToolRegistration> = {
	readonly key: string;
	readonly tag?: boolean;
	render(input: PromptInput<T>, context: Context): string | undefined | Promise<string | undefined>;
};

/** An interceptor for a tool implementation or prompt section renderer. */
export type Wrap<T extends ToolRegistration = ToolRegistration> =
	| { readonly kind: "tool"; readonly tool: string; wrap(tool: T): T }
	| { readonly kind: "section"; readonly section: string; wrap(section: PromptSection<T>): PromptSection<T> };

/** Conversation services available while an extension hook runs. */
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
	runWorkflow?<I extends EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(
		key: string,
		options: Pick<ChildRunOptions<I>, "workflow" | "version" | "input" | "concurrencyKey">,
	): Promise<RunOutcome<R>>;
	agent(context?: Context): Promise<ResolvedAgent>;
	now(): number;
	entry(id: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	entries(
		query?: Omit<EntryQuery, "conversationId">,
		limit?: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<EntryRecord, Cursor>>;
	getState<T = JsonValue>(namespace: string, context?: Context): Promise<T | undefined>;
	putState<T = JsonValue>(
		namespace: string,
		value: T,
		options?: { readonly forkPolicy?: ForkStatePolicy },
		context?: Context,
	): Promise<void>;
	readState<T>(state: StateDefinition<T>, context?: Context): Promise<T>;
	writeState<T>(state: StateDefinition<T>, value: T, context?: Context): Promise<void>;
	updateState<T>(state: StateDefinition<T>, updater: (current: T) => T, context?: Context): Promise<T>;
};

/** Return type accepted from a synchronous or asynchronous hook. */
// biome-ignore lint/suspicious/noConfusingVoidType: Hooks may return without a decision.
export type HookResult<T> = T | undefined | void | Promise<T | undefined | void>;

/** Instructions for handling a proposed call before the tool executes. */
export type BeforeToolDecision =
	| { readonly kind: "allow"; readonly arguments?: ToolHookCall["arguments"] }
	| { readonly kind: "block"; readonly reason: string; readonly isError?: boolean }
	| { readonly kind: "sleep"; readonly sleep: GateSleep };

/** Instructions for the agent loop after a batch of tool calls. */
export type AfterToolsDecision = ToolControl;

/** Choose how the loop proceeds when the agent yields control. */
export type YieldDecision = { readonly continue: UserInput };

/** Final information passed to extensions after an agent run. */
export type RunSummary = {
	readonly runId: string;
	readonly status: "done" | "unanswered";
	readonly firstEntryId?: EntryId;
	readonly answerEntryId?: EntryId;
	readonly reason?: string;
	readonly error?: string;
	readonly turns: number;
};

/** Context available to an extension before a summary is committed. */
export type CompactionHookInput = {
	readonly reason: CompactionReason;
	readonly entries: readonly EntryRecord[];
	readonly messages: readonly Message[];
	readonly firstKept: EntryId;
	readonly instructions?: string;
};

/** Extension response to a proposed compaction. */
export type CompactionHookDecision =
	{ readonly kind: "decline" } | { readonly kind: "summary"; readonly summary: string };

/** Optional callbacks for agent turns, tool execution, compaction and run completion. */
export type AgentHooks = {
	/** Choose a registered model for this request before context sizing. The prepared choice also applies to retries. */
	selectModel?(
		request: { readonly model: ModelRef; readonly messages: readonly Message[] },
		api: HookApi,
		context: Context,
	): HookResult<ModelRef>;
	beforeRequest?(
		request: { readonly messages: readonly Message[] },
		api: HookApi,
		context: Context,
	): HookResult<{ readonly messages: readonly Message[] }>;
	beforeProviderRequest?(
		request: { readonly model: Model<Api>; readonly payload: unknown },
		api: HookApi,
		context: Context,
	): HookResult<{ readonly payload: unknown }>;
	afterResponse?(message: AssistantMessage, api: HookApi, context: Context): void | Promise<void>;
	beforeTool?(call: ToolHookCall, api: HookApi, context: Context): HookResult<BeforeToolDecision>;
	afterTool?(
		call: ToolHookCall,
		result: ToolExecutionResult,
		api: HookApi,
		context: Context,
	): HookResult<ToolExecutionResult>;
	afterTools?(
		results: readonly NestedToolExecutionResult[],
		api: HookApi,
		context: Context,
	): HookResult<AfterToolsDecision>;
	onYield?(answer: AssistantMessage, api: HookApi, context: Context): HookResult<YieldDecision>;
	afterRun?(summary: RunSummary, api: HookApi, context: Context): void | Promise<void>;
	beforeCompact?(input: CompactionHookInput, api: HookApi, context: Context): HookResult<CompactionHookDecision>;
};
