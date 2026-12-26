import type { WakeData } from "../tools/tool-input.ts";
import type { JsonRepresentation } from "@tome/ai";
import type { ActivityContext, EngineJsonValue, SignalSubscription } from "@tome/core/engine";
import type { JsonValue, JsonObject } from "@tome/spine/json";
import type { BoundedOutput } from "@tome/spine/output";
import type { UserInput } from "../conversations/conversation-records.ts";
import type { GateSleep, ToolControl, ToolDiagnostic, ToolExecutionResult, ToolPark } from "../tools/tool-execution.ts";
import type { ConversationRetryPolicy, ModelRef } from "../agents/agent-options.ts";

export const AGENT_LOOP_ID = "tome.agentLoop";
export const CONTEXT_COMPACTION_ID = "tome.contextCompaction";
export const GATE_RECHECK_SIGNAL = "tome.internal.gate-recheck";
export const PENDING_GATES_STATE = "tome.pending-gates";
export type PendingGate = { readonly runId: string; readonly callId: string; readonly key: string };

export type RetrySnapshot = ConversationRetryPolicy;

export type AgentLoopInput = {
	readonly conversationId: number;
	/** Omitted by earlier persisted runs. */
	readonly answerBoundaryVersion?: 2;
};

export type AgentLoopOutput = {
	readonly status: "done" | "unanswered";
	readonly answerEntryId?: number;
	readonly reason?: string;
	readonly error?: string;
	readonly turns: number;
};

export type ContextCompactionInput = {
	readonly conversationId: number;
	readonly reason: "manual" | "threshold" | "overflow";
	readonly blocking: boolean;
	/** Automatic compaction uses the prepared request's model. Older runs and manual requests use the saved model. */
	readonly model?: ModelRef;
	/** A background request becomes stale when a newer summary or reset takes effect. */
	readonly backgroundCutoffEntryId?: number;
	readonly instructions?: string;
};

/** Recorded result of the workflow that summarizes older context. */
export type ContextCompactionOutput = {
	readonly status: "compacted" | "queued" | "skipped" | "failed";
	readonly entryId?: number;
	readonly submissionId?: number;
	readonly error?: string;
};

export type PrepareTurnResult =
	| {
			readonly kind: "ready";
			readonly cutoffEntryId: number;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly maxTurns?: number;
			readonly toolExecution: "parallel" | "sequential";
			readonly steeringMode: "all" | "one-at-a-time";
			readonly followUpMode: "all" | "one-at-a-time";
			readonly afterFailedRun: "keep" | "drain" | "withdraw";
			readonly retry: RetrySnapshot;
			readonly compaction: "none" | "blocking" | "background";
			readonly overflowCompactionEnabled: boolean;
	  }
	| {
			readonly kind: "stop";
			readonly superseded?: true;
			readonly reason: "no_model" | "nothing_to_answer" | "turn_limit";
			readonly error: string;
			readonly afterFailedRun: "keep" | "drain" | "withdraw";
	  };

export type PlannedToolCall = {
	readonly callId: string;
	readonly name: string;
	readonly executionMode: "parallel" | "sequential";
	readonly replay: "safe" | "unsafe";
	readonly unoffered?: boolean;
};

export type CallModelResult =
	| {
			readonly kind: "ok";
			readonly assistantEntryId: number;
			readonly toolCalls: readonly PlannedToolCall[];
	  }
	| {
			readonly kind: "deferred";
			readonly handle: EngineJsonValue;
			readonly pollAfterMs: number;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly offeredNames?: readonly string[];
	  }
	| {
			readonly kind: "overflow";
			readonly assistantEntryId?: number;
			readonly error: string;
	  }
	| {
			readonly kind: "retryable_error";
			readonly assistantEntryId?: number;
			readonly error: string;
			readonly retryAt: number;
	  }
	| {
			readonly kind: "error" | "aborted";
			readonly assistantEntryId?: number;
			readonly error: string;
	  };

export type GateToolResult =
	| { readonly kind: "allow"; readonly args: EngineJsonValue }
	| { readonly kind: "blocked"; readonly entryId: number; readonly control?: ToolControl }
	| {
			readonly kind: "sleep";
			readonly recheckKey?: string;
			readonly until?: number;
			readonly signals?: readonly SignalSubscription[];
	  };

export type ToolWakePayload = WakeData<EngineJsonValue>;

export type ExecToolResult =
	| {
			readonly kind: "done";
			readonly entryId: number;
			readonly isError: boolean;
			readonly control?: ToolControl;
	  }
	| {
			readonly kind: "park_sleep";
			readonly until?: number;
			readonly signals?: readonly SignalSubscription[];
			readonly checkpoint?: EngineJsonValue;
	  }
	| {
			readonly kind: "park_wait";
			readonly until?: number;
			readonly runIds: readonly string[];
			readonly policy: "allSettled" | "any" | "failFast";
			readonly cancelRemaining?: boolean;
			readonly checkpoint?: EngineJsonValue;
	  };

export type AfterToolsResult = {
	readonly terminate: boolean;
	readonly handoffApplied: boolean;
	/** Limit after tool hooks. Null means unlimited. Earlier journals omit this field and use the prepared limit. */
	readonly maxTurns?: number | null;
	readonly ownedSubagentRunIds?: readonly string[];
};

export type OnYieldResult = {
	readonly continueTurn: boolean;
	readonly continuation?: UserInput;
	readonly ownedSubagentRunIds?: readonly string[];
};

export type DrainBoundaryStepResult = {
	readonly placedCount: number;
	readonly reset: boolean;
};

export type SettleRunStepResult = {
	/** Recheck owned submissions after these runs finish. An empty list means a queued input has no active run. */
	readonly pendingSubagentRuns?: readonly string[];
	readonly nextRunId?: string;
	readonly afterRun?: true;
	readonly continued?: true;
};

export type SelectCompactionResult =
	| { readonly kind: "skip" }
	| { readonly kind: "error"; readonly error: string }
	| { readonly kind: "done"; readonly entryId?: number; readonly submissionId?: number }
	| {
			readonly kind: "summarize";
			readonly tailEntryId: number;
			readonly firstKeptEntryId: number;
			readonly expectedHead: number | null;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly retry: RetrySnapshot;
	  };

export type SummarizeCompactionResult =
	| { readonly kind: "ok"; readonly summary: string }
	| { readonly kind: "retryable_error"; readonly error: string; readonly retryAt: number }
	| { readonly kind: "error"; readonly error: string };

export type CommitCompactionResult = {
	readonly entryId?: number;
	readonly submissionId?: number;
};

/** Step names, inputs, and return values for all built-in workflows. Each key names a durable journal operation. */
export type AgentActivityMap = {
	"turn.prepare": (
		input: {
			readonly conversationId: number;
			readonly turn: number;
			readonly turnCount?: number;
			readonly alreadyCompacted: boolean;
		},
		ctx: ActivityContext,
	) => Promise<PrepareTurnResult>;
	"turn.callModel": (
		input: {
			readonly conversationId: number;
			readonly cutoffEntryId: number;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly attempt: number;
		},
		ctx: ActivityContext,
	) => Promise<CallModelResult>;
	"turn.pollDeferred": (
		input: {
			readonly conversationId: number;
			readonly cutoffEntryId: number;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly handle: EngineJsonValue;
			readonly attempt: number;
			readonly offeredNames?: readonly string[];
		},
		ctx: ActivityContext,
	) => Promise<CallModelResult>;
	"turn.cancelDeferred": (
		input: {
			readonly conversationId: number;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly handle: EngineJsonValue;
		},
		ctx: ActivityContext,
	) => Promise<null>;
	"tool.gate": (
		input: {
			readonly conversationId: number;
			readonly assistantEntryId: number;
			readonly callId: string;
			readonly unoffered?: boolean;
			readonly wake?: ToolWakePayload;
			readonly recheckKey?: string;
		},
		ctx: ActivityContext,
	) => Promise<GateToolResult>;
	"tool.exec": (
		input: {
			readonly conversationId: number;
			readonly assistantEntryId: number;
			readonly callId: string;
			readonly args: EngineJsonValue;
			readonly unoffered?: boolean;
			readonly checkpoint?: EngineJsonValue;
			readonly wake?: ToolWakePayload;
		},
		ctx: ActivityContext,
	) => Promise<ExecToolResult>;
	"tool.cancel": (
		input: {
			readonly conversationId: number;
			readonly assistantEntryId: number;
			readonly callId: string;
			readonly args: EngineJsonValue;
			/** Execution was interrupted before the workflow received a result. */
			readonly onlyIfParked?: boolean;
			readonly checkpoint?: EngineJsonValue;
		},
		ctx: ActivityContext,
	) => Promise<null>;
	"tool.afterTools": (
		input: {
			readonly conversationId: number;
			readonly assistantEntryId: number;
			readonly toolResultEntryIds: readonly number[];
			readonly controls: readonly ToolControl[];
		},
		ctx: ActivityContext,
	) => Promise<AfterToolsResult>;
	"turn.onYield": (
		input: {
			readonly conversationId: number;
			readonly assistantEntryId: number;
			readonly deferContinuation?: true;
		},
		ctx: ActivityContext,
	) => Promise<OnYieldResult>;
	"turn.drainBoundary": (
		input: {
			readonly conversationId: number;
			readonly at: "postTools" | "final";
			readonly steeringMode: "all" | "one-at-a-time";
			readonly followUpMode: "all" | "one-at-a-time";
		},
		ctx: ActivityContext,
	) => Promise<DrainBoundaryStepResult>;
	"turn.settleRun": (
		input: {
			readonly conversationId: number;
			readonly status: "done" | "unanswered";
			readonly answerEntryId?: number;
			readonly reason?:
				| "aborted"
				| "failed"
				| "reset"
				| "stale"
				| "turn_limit"
				| "no_model"
				| "nothing_to_answer"
				| "interrupted";
			readonly error?: string;
			readonly afterFailedRun: "keep" | "drain" | "withdraw";
			readonly turns: number;
			readonly assistantEntryId?: number;
			readonly completedCallIds?: readonly string[];
			readonly continuation?: UserInput;
		},
		ctx: ActivityContext,
	) => Promise<SettleRunStepResult>;
	"turn.abortCleanup": (
		input: {
			readonly conversationId: number;
			readonly assistantEntryId?: number;
			readonly completedCallIds: readonly string[];
			readonly turns: number;
		},
		ctx: ActivityContext,
	) => Promise<void>;
	"signal.checkBuffered": (
		input: {
			readonly runId: string;
			readonly subscriptions: readonly SignalSubscription[];
		},
		ctx: ActivityContext,
	) => Promise<{
		readonly kind: "signal";
		readonly signal: string;
		readonly key: string;
		readonly value: EngineJsonValue;
	} | null>;
	"compaction.select": (input: ContextCompactionInput, ctx: ActivityContext) => Promise<SelectCompactionResult>;
	"compaction.summarize": (
		input: {
			readonly conversationId: number;
			readonly reason: "manual" | "threshold" | "overflow";
			readonly tailEntryId: number;
			readonly firstKeptEntryId: number;
			readonly modelProvider: string;
			readonly modelId: string;
			readonly instructions?: string;
			readonly attempt: number;
		},
		ctx: ActivityContext,
	) => Promise<SummarizeCompactionResult>;
	"compaction.commit": (
		input: {
			readonly conversationId: number;
			readonly reason: "manual" | "threshold" | "overflow";
			readonly blocking: boolean;
			readonly firstKeptEntryId: number;
			readonly expectedHead: number | null;
			readonly tailEntryId?: number;
			readonly summary: string;
		},
		ctx: ActivityContext,
	) => Promise<CommitCompactionResult>;
	"compaction.fail": (
		input: {
			readonly conversationId: number;
			readonly reason: "manual" | "threshold" | "overflow";
			readonly error: string;
		},
		ctx: ActivityContext,
	) => Promise<void>;

	"tool.cancelRuns": (
		input: {
			readonly runIds: readonly string[];
			readonly reason: string;
		},
		ctx: ActivityContext,
	) => Promise<null>;
	"tool.joinWake": (input: ToolWakePayload, ctx: ActivityContext) => Promise<ToolWakePayload>;
	"tool.nestedGate": (input: NestedToolGateInput, ctx: ActivityContext) => Promise<NestedToolGateResult>;
	"tool.nestedExec": (input: NestedToolStepInput, ctx: ActivityContext) => Promise<NestedToolStepResult>;
	"tool.nestedCancel": (input: NestedToolStepInput, ctx: ActivityContext) => Promise<null>;
	"turn.afterRun": (input: Parameters<AgentActivityMap["turn.settleRun"]>[0], ctx: ActivityContext) => Promise<void>;
	"turn.finishRun": (
		input: Parameters<AgentActivityMap["turn.settleRun"]>[0],
		ctx: ActivityContext,
	) => Promise<SettleRunStepResult>;
};

export const NESTED_TOOL_WORKFLOW = "tome.agent.nested-tool";

export type NestedToolGate = {
	readonly index: number;
	readonly sleep: GateSleep;
	readonly arguments?: JsonObject;
	readonly registryToken?: string;
};

export type NestedToolGateResult =
	| { readonly kind: "allow"; readonly args: JsonObject }
	| { readonly kind: "sleep"; readonly args: JsonObject; readonly gate: NestedToolGate; readonly recheckKey?: string }
	| { readonly kind: "blocked"; readonly result: JsonRepresentation<ToolExecutionResult> };

export type NestedToolInput = {
	readonly gate?: NestedToolGate;
	readonly namespace?: string | null;
	readonly conversationId: number;
	readonly memoRunId: string;
	readonly memoStepKey: string;
	readonly legacyStepKeys: readonly string[];
	readonly call: {
		readonly type: "toolCall";
		readonly id: string;
		readonly name: string;
		readonly arguments: JsonObject;
		readonly parent?: { readonly runId: string; readonly callId: string };
	};
	readonly emitProgress: boolean;
	readonly progressCallId: string;
};

export type NestedToolOutput = {
	readonly result: JsonRepresentation<ToolExecutionResult>;
	readonly retained: BoundedOutput;
	readonly diagnostics: readonly ToolDiagnostic[];
	readonly details?: JsonValue;
	readonly durationMs: number;
};

type NestedToolStepInput = NestedToolInput & {
	readonly gateOnly?: true;
	readonly checkpoint?: JsonValue;
	readonly wake?: ToolWakePayload;
};

export type NestedToolStepResult =
	{ readonly kind: "done"; readonly value: NestedToolOutput } | { readonly kind: "park"; readonly park: ToolPark };

type NestedToolGateInput = NestedToolInput & {
	readonly gate: NestedToolGate;
	readonly wake?: ToolWakePayload;
	readonly recheckKey?: string;
	readonly recheck?: true;
};
