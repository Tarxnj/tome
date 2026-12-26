import type { ModelThinkingLevel, SimpleStreamOptions } from "@tome/ai";
import type { AfterFailedRun, QueueMode } from "../conversations/conversation-records.ts";

/** Token budgets for starting a summary, keeping recent messages and leaving room for a reply. */
export type CompactionPolicy = {
	readonly enabled: boolean;
	/** Leave this much context for the next turn. Summary output follows stream.maxTokens or the provider default. */
	readonly reserveTokens: number;
	readonly keepRecentTokens: number;
	readonly backgroundTokens: number;
};

/** Override summary budgets for a conversation or for individual models. */
export type CompactionSettings = Partial<CompactionPolicy> & {
	readonly modelOverrides?: Record<string, Partial<CompactionPolicy>>;
};

/** Limit model retries and the delay between attempts. */
export type ConversationRetryPolicy = {
	readonly enabled: boolean;
	readonly maxRetries: number;
	readonly baseDelayMs: number;
	readonly maxDelayMs: number;
};

/** Provider request options that a conversation may supply. The runtime manages cancellation and the session ID. */
export type ConversationStreamOptions = Omit<
	SimpleStreamOptions,
	"signal" | "sessionId" | "telemetry" | "onPayload" | "reasoning"
>;

/** Choose whether to retain partial text, retry the model request or do both after interruption. */
export type InterruptedModelStreamPolicy = "commit_partial" | "commit_and_retry" | "retry";

/** Control how often progress is published and saved, and how interrupted streams recover. */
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

/** Optional overrides for the runtime defaults. Call resolveSettings for the complete values. */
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

/** Effective retry, context, streaming and execution policies after applying defaults. */
export type ResolvedRuntimeSettings = {
	readonly retry: ConversationRetryPolicy;
	readonly compaction: CompactionPolicy & { readonly modelOverrides: Record<string, Partial<CompactionPolicy>> };
	readonly stream: ConversationStreamOptions;
	readonly progress: Required<ProgressPolicy>;
	readonly steeringMode: QueueMode;
	readonly followUpMode: QueueMode;
	readonly afterFailedRun: AfterFailedRun;
	readonly toolExecution: ToolExecutionMode;
};

/** Saved model, instructions, working directory and tool selection for a conversation. */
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

/** Patch saved agent settings. Omitted fields stay unchanged and null clears an override. */
export type AgentChange = {
	readonly [K in keyof AgentState]?: AgentState[K] | null;
};

/** Select a model by provider and model ID without embedding credentials in the conversation. */
export type ModelRef = { readonly provider: string; readonly modelId: string };

/** Choose whether tool calls in one assistant response can run together. */
export type ToolExecutionMode = "parallel" | "sequential";

/** Identifies an explicit request, a budget threshold or a context overflow that triggered a summary. */
export type CompactionReason = "manual" | "threshold" | "overflow";
