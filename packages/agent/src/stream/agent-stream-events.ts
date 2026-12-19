import type { AssistantMessageEvent } from "@tome/ai";
import type { JsonValue } from "@tome/core/json";
import type { RunSummary } from "../extensions/hooks.ts";
import type { ToolDiagnostic } from "../tools/tool-execution.ts";
import type { EntryRecord, SettledSubmissionRecord } from "../conversations/conversation-records.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { CompactionReason } from "../agents/agent-options.ts";

/** Live update from the agent loop. Use the store to recover committed history. */
export type AgentStreamEvent =
	| { readonly type: "state_changed"; readonly conversationId: ConversationId; readonly namespace: string }
	| { readonly type: "run_start"; readonly conversationId: ConversationId; readonly runId: string }
	| {
			readonly type: "run_end";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly summary: RunSummary;
	  }
	| {
			readonly type: "turn_start";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly turn: number;
	  }
	| {
			readonly type: "assistant_event";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly seq: number;
			readonly event: AssistantMessageEvent;
	  }
	| {
			readonly type: "entry_appended";
			readonly conversationId: ConversationId;
			readonly entries: readonly EntryRecord[];
	  }
	| {
			readonly type: "tool_start";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly callId: string;
			readonly name: string;
			readonly parentCallId?: string;
			readonly parentRunId?: string;
	  }
	| {
			readonly type: "tool_progress";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly callId: string;
			readonly parentRunId?: string;
			readonly parentCallId?: string;
			readonly output: string;
			readonly droppedBytes: number;
			readonly droppedLines: number;
			readonly details?: JsonValue;
			readonly diagnostics?: readonly ToolDiagnostic[];
	  }
	| {
			readonly type: "tool_parked";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly callId: string;
			readonly parentRunId?: string;
			readonly parentCallId?: string;
			readonly kind: "sleep" | "wait";
	  }
	| {
			readonly type: "tool_end";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly callId: string;
			readonly parentRunId?: string;
			readonly parentCallId?: string;
			readonly name: string;
			readonly isError: boolean;
	  }
	| {
			readonly type: "retry_scheduled";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly attempt: number;
			readonly retryAt: number;
			readonly error: string;
	  }
	| {
			readonly type: "compaction_start";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly reason: CompactionReason;
			readonly blocking: boolean;
	  }
	| {
			readonly type: "compaction_end";
			readonly conversationId: ConversationId;
			readonly runId: string;
			readonly reason: CompactionReason;
			readonly entryId?: EntryId;
			readonly error?: string;
	  }
	| {
			readonly type: "submission_settled";
			readonly conversationId: ConversationId;
			readonly submission: SettledSubmissionRecord;
	  };
