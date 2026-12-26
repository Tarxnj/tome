import type { UserMessage, AssistantMessage, Message, Usage } from "@tome/ai";
import type { JsonValue, JsonObject } from "@tome/spine/json";
import type { ToolDiagnostic } from "../tools/tool-execution.ts";
import type { ConversationId, EntryId, SubmissionId } from "./record-ids.ts";

/** Names a piece of conversation state and sets its initial value and behavior on fork. */
export type StateDefinition<T = JsonValue> = {
	readonly namespace: string;
	readonly forkPolicy: ForkStatePolicy;
	initial(): T;
};

/** A change to what an earlier entry contributes to the model context. */
export type ContextEdit =
	| { readonly target: EntryId; readonly action: "omit" }
	| { readonly target: EntryId; readonly action: "replace"; readonly messages: readonly Message[] };

/** A persisted event with a store-assigned ID and optional model messages. */
export type EntryRecord<Data extends JsonValue = JsonValue> = {
	readonly id: EntryId;
	readonly conversationId: ConversationId;
	readonly seq: number;
	readonly kind: string;
	readonly timestamp: number;
	readonly data?: Data;
	readonly model?: readonly Message[];
	readonly head?: EntryId;
	readonly edits?: readonly ContextEdit[];
};

/** Content and context edits to append before the store assigns an entry ID. */
export type EntryDraft<Data extends JsonValue = JsonValue> = {
	readonly kind: string;
	readonly timestamp?: number;
	readonly data?: Data;
	readonly model?: readonly Message[];
	readonly head?: EntryId | "self";
	readonly edits?: readonly ContextEdit[];
};

/** Entry fields for a caller that supplies the kind separately. */
export type EntryBody<Data extends JsonValue = JsonValue> = Omit<EntryDraft<Data>, "kind">;

/** A named entry kind with a type guard for records of that kind. */
export interface Entry<Data extends JsonValue = never> {
	readonly kind: string;
	is(entry: EntryRecord | undefined): entry is EntryRecord<Data>;
}

/** Select a range of entries from one conversation in the requested order. */
export type EntryQuery = {
	readonly conversationId: ConversationId;
	readonly minEntryId?: EntryId;
	readonly maxEntryId?: EntryId;
	readonly order?: "ascending" | "descending";
};

/** Saved conversation metadata. Fork ancestry and workflow ownership are independent. */
export type ConversationRecord = {
	/** Workflow that owns this conversation, independent of its fork parent. */
	readonly ownerRunId?: string;
	readonly id: ConversationId;
	readonly parentId?: ConversationId;
	readonly forkAtEntryId?: EntryId;
	readonly createdAt: number;
	readonly metadata?: JsonObject;
};

/** Tracks the run responsible for the current turn and its accepted submissions. */
export type ActiveRunRecord = {
	readonly runId: string;
	readonly pendingDispatch?: true | { readonly parentRunId: string };
	readonly startedAt: number;
	readonly turn: number;
	readonly submissions: readonly SubmissionId[];
	readonly firstEntryId?: EntryId;
};

/** Choose whether to steer a busy run, queue a follow-up or reject the input. */
export type SubmissionDelivery = "steer" | "followUp" | "reject";

/** Default durable signal name delivered when a submission with `notify` settles. */
export const SUBMISSION_SETTLED_SIGNAL = "tome.submissionSettled";

/** Durable workflow signal target notified when a submission reaches a terminal settlement. */
export type SubmissionNotify = {
	readonly runId: string;
	readonly key: string;
	readonly signal?: string;
};

/** Payload delivered with a `SubmissionDraft.notify` workflow signal. */
export type SubmissionSettledSignal = {
	readonly id: SubmissionId;
	readonly conversationId: ConversationId;
	readonly type: SubmissionDraft["type"];
	readonly status: "done" | "unanswered";
	readonly settlement: SubmissionSettlement;
	readonly createdAt: number;
	readonly requestId?: string;
	readonly entryId?: EntryId;
	readonly runId?: string;
};

/** Provide user content, a custom entry or both. A request ID makes retries identifiable. */
export type InputSubmissionDraft = {
	readonly type: "input";
	readonly whenBusy?: SubmissionDelivery;
	readonly whenIdle?: "reject";
	readonly onAbort?: "withdraw" | "keep";
	readonly requestId?: string;
	readonly notify?: SubmissionNotify;
} & (
	| { readonly content: UserInput; readonly entry?: EntryDraft }
	| { readonly entry: EntryDraft; readonly content?: UserInput }
);

/** Append an entry, optionally checking that the conversation head has not changed. */
export type WriteSubmissionDraft = {
	readonly type: "write";
	readonly entry: EntryDraft;
	readonly expectedHead?: EntryId | null;
	/** Selection tail for a summary with a numeric head. Later edits to its prefix make this write stale. */
	readonly summaryTail?: EntryId;
	readonly requestId?: string;
	readonly notify?: SubmissionNotify;
};

/** Resume processing without supplying a new user message. */
export type ContinueSubmissionDraft = {
	readonly type: "continue";
	readonly requestId?: string;
	readonly notify?: SubmissionNotify;
};

/** A request to add input, write an entry or continue the conversation. */
export type SubmissionDraft = InputSubmissionDraft | WriteSubmissionDraft | ContinueSubmissionDraft;

/** Describes how a submission finished and whether it produced an answer. */
export type SubmissionSettlement =
	| { readonly status: "done"; readonly answerEntryId?: EntryId; readonly entryId?: EntryId }
	| {
			readonly status: "unanswered";
			readonly reason:
				| "aborted"
				| "failed"
				| "reset"
				| "stale"
				| "turn_limit"
				| "no_model"
				| "nothing_to_answer"
				| "interrupted";
			readonly error?: string;
	  };

/** The store's record of a request from admission through settlement. */
export type SubmissionRecord = {
	readonly id: SubmissionId;
	readonly conversationId: ConversationId;
	readonly type: SubmissionDraft["type"];
	readonly requestId?: string;
	readonly delivery?: SubmissionDelivery;
	readonly draft: SubmissionDraft;
	readonly status: "queued" | "placed" | "done" | "unanswered";
	readonly createdAt: number;
	readonly entryId?: EntryId;
	readonly runId?: string;
	readonly settlement?: SubmissionSettlement;
};

/** A finished request with its settlement available for inspection. */
export type SettledSubmissionRecord = SubmissionRecord & {
	readonly status: "done" | "unanswered";
	readonly settlement: SubmissionSettlement;
};

/** Entries and their contributions to the current sequence of model messages. */
export type ContextView = {
	readonly head: (EntryRecord & { readonly head: EntryId }) | undefined;
	readonly entries: readonly EntryRecord[];
	readonly contributions: readonly (readonly Message[])[];
	readonly messages: readonly Message[];
};

/** Usage totals grouped by model and tool. */
export type UsageState = {
	readonly models: Record<string, Usage>;
	readonly tools: Record<string, Usage>;
};

/** A partial assistant response from one attempt at a model step. */
export type ModelProgressPayload = {
	readonly kind: "model";
	readonly stepKey: string;
	readonly attempt: number;
	readonly message: AssistantMessage;
};

/** The retained output of one tool call and counts of any discarded output. */
export type ToolProgressPayload = {
	readonly kind: "tool";
	readonly stepKey: string;
	readonly callId: string;
	readonly parentCallId?: string;
	readonly parentRunId?: string;
	/** The conversation's active run when the immediate parent is itself a nested tool. */
	readonly conversationRunId?: string;
	/** False keeps the draft for interruption recovery only. */
	readonly emitProgress?: boolean;
	readonly toolName: string;
	readonly output: string;
	readonly droppedBytes: number;
	readonly droppedLines: number;
	readonly details?: JsonValue;
	readonly diagnostics?: readonly ToolDiagnostic[];
};

/** A progress update from a model step or a tool call. */
export type StreamProgressPayload = ModelProgressPayload | ToolProgressPayload;

/** The most recent saved update for a progress key in a conversation run. */
export type StreamProgressRecord = {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly key: string;
	readonly payload: StreamProgressPayload;
	readonly updatedAt: number;
};

/** Opaque continuation token returned by the store. Pass it back with the same query. */
export type Cursor = string;

/** A slice of results and an optional cursor for the next slice. */
export type Page<T, C = Cursor> = { readonly items: readonly T[]; readonly next?: C };

/** Text or content blocks accepted as a user message. */
export type UserInput = UserMessage["content"];

/** Consume queued requests together or one at a time at a turn boundary. */
export type QueueMode = "all" | "one-at-a-time";

/** Decide what happens to requests still queued when a run fails. */
export type AfterFailedRun = "keep" | "drain" | "withdraw";

/** Initialize a fork from state at the branch point, the latest state or the initial value. */
export type ForkStatePolicy = "asOf" | "current" | "initial";
