import type { Usage } from "@tome/ai";
import type { Context } from "@tome/kit/context";
import type { JsonValue, JsonObject } from "@tome/kit/json";
import type { SnapshotSource } from "@tome/kit/state";
import type { ApplicationTransactionScope, StepCommitTransaction } from "@tome/core/engine";
import type { Documents } from "../documents/document-service.ts";
import type { DocumentReader, DocumentStorage } from "../documents/document-contracts.ts";
import type {
	ActiveRunRecord,
	AfterFailedRun,
	ConversationRecord,
	Cursor,
	EntryDraft,
	EntryQuery,
	EntryRecord,
	ForkStatePolicy,
	Page,
	QueueMode,
	SettledSubmissionRecord,
	StreamProgressPayload,
	StreamProgressRecord,
	SubmissionDraft,
	SubmissionRecord,
	SubmissionSettlement,
	UsageState,
	UserInput,
} from "../conversations/conversation-records.ts";
import type { ConversationId, EntryId, SubmissionId } from "../conversations/record-ids.ts";

/** Time and run ID allocation for one submission. */
export type AdmitOptions = { readonly now: number; readonly runIdFactory: () => string };

/** Read state at an entry visible to this conversation. Omit the entry to read the latest value. */
export type StateReadOptions = { readonly atEntryId?: EntryId };

/** Branch inheritance and an optional retry key scoped to this conversation and namespace. */
export type StateWriteOptions = { readonly forkPolicy?: ForkStatePolicy; readonly idempotencyKey?: string };

/** An undefined return value leaves the current state unchanged. */
export type StateUpdater<T> = (current: T | undefined) => T | undefined;

/** The memo scope identifies a single state decision, including a decision to leave state unchanged. */
export type StateMemo<M> = { readonly scopeKey: string; readonly value: M };

/** The current state, stored memo and whether this call recorded it. */
export type StateMemoResult<T, M> = { readonly value: T | undefined; readonly memo: M; readonly created: boolean };

/** How the store placed an incoming request and whether the request was already known. */
export type AdmitResult =
	| {
			readonly action: "start_run";
			readonly submission: SubmissionRecord;
			readonly runId: string;
			readonly entry?: EntryRecord;
			readonly drainedEntries?: readonly EntryRecord[];
			readonly drainedSettled?: readonly SettledSubmissionRecord[];
			readonly duplicate: boolean;
	  }
	| {
			readonly action: "queued" | "placed" | "done" | "stale";
			readonly submission: SubmissionRecord;
			readonly entry?: EntryRecord;
			readonly duplicate: boolean;
	  };

/** Select the queued submissions that may be processed at a turn boundary. */
export type DrainBoundaryOptions = {
	readonly runId: string;
	readonly at: "postTools" | "final";
	readonly steeringMode: QueueMode;
	readonly followUpMode: QueueMode;
	readonly now: number;
	readonly idempotencyKey?: string;
};

/** Entries and settlements produced by draining the queue. */
export type DrainBoundaryResult = {
	readonly placed: readonly SubmissionRecord[];
	readonly entries: readonly EntryRecord[];
	readonly stale: readonly SettledSubmissionRecord[];
	readonly reset: boolean;
};

/** Identify the active run and describe how it ended. */
export type SettleRunOptions = {
	readonly runId: string;
	readonly settlement: SubmissionSettlement;
	readonly afterFailedRun: AfterFailedRun;
	readonly now: number;
	readonly idempotencyKey?: string;
	readonly retainActiveRun?: boolean;
	readonly steeringMode?: QueueMode;
	readonly followUpMode?: QueueMode;
	readonly continuation?: UserInput;
};

/** Changes to the conversation and its queue after finalizing a run. */
export type SettleRunResult = {
	readonly settled: readonly SettledSubmissionRecord[];
	readonly retainedActiveRun?: true;
	readonly continued?: true;
	readonly appendedEntries?: readonly EntryRecord[];
	readonly nextRun?: {
		readonly runId: string;
		readonly submission: SubmissionRecord;
		readonly entry?: EntryRecord;
		readonly entries?: readonly EntryRecord[];
	};
};

/** Conditions and identifiers for appending a batch to a conversation. */
export type AppendEntriesOptions = {
	readonly idempotencyKey?: string;
	readonly now?: number;
	readonly usage?: { readonly bucket: "models" | "tools"; readonly key: string; readonly usage: Usage };
	readonly expectedHead?: EntryId | null;
	/** Selection tail for a summary at the start of the batch. Later edits to its prefix prevent the append. */
	readonly summaryTail?: EntryId;
	readonly memo?: { readonly scopeKey: string; readonly makeValue: (entries: readonly EntryRecord[]) => JsonValue };
};

/** Result of checking stored signals for a matching wake-up. */
export type SignalBufferOutcome<T extends JsonValue = JsonValue> =
	{ readonly kind: "signal"; readonly signal: string; readonly key: string; readonly value: T } | undefined;

/** State operations available inside an atomic submission callback. */
export type SubmissionStateStore = Pick<ConversationStore, "getState" | "putState" | "updateState">;
/** Read operations available without a writable conversation store. */
export type ConversationReadStore = Pick<
	ConversationStore,
	| "getConversation"
	| "scanEntries"
	| "latestEntryId"
	| "getEntry"
	| "getState"
	| "getUsage"
	| "getActiveRun"
	| "getProgress"
	| "listProgress"
> & { readonly documents?: DocumentReader };

/** Store operations bound to the same commit. */
export type ConversationTransaction = {
	readonly store: ConversationStore;
	readonly documents: Documents;
	readonly sequence: number;
	readonly scope: ApplicationTransactionScope;
};

/** Storage-level options for allocating a conversation and recording its ownership. */
export type CreateConversationOptions = {
	readonly ownerRunId?: string;
	readonly metadata?: JsonObject;
	readonly now?: number;
	readonly idempotencyKey?: string;
	readonly initialState?: readonly {
		readonly namespace: string;
		readonly value: JsonValue;
		readonly forkPolicy?: ForkStatePolicy;
	}[];
};

/** Persistence contract for conversation history, queued submissions, state and run settlement. */
export interface ConversationStore {
	/** A read-only store observes committed data and rejects writes, including through transactions. */
	readonly readOnly?: boolean;
	readonly documents?: DocumentStorage;
	transaction?<T>(callback: (transaction: ConversationTransaction) => Promise<T>): Promise<T>;
	/** Join an active step commit transaction from an engine sharing the same underlying store. */
	joinTransaction?(transaction: StepCommitTransaction): Promise<ConversationTransaction>;
	readonly supportsAtomicSubmissionState?: true;
	readTransaction?<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T>;
	subscribeCommits?(listener: () => void): () => void;
	/** Read a coherent committed snapshot and its revision from a memory, SQLite or PostgreSQL store. */
	observationSource?<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T>;
	readonly supportsIdempotentConversationCreation?: true;
	readonly supportsIdempotentForks?: true;
	readonly supportsRetainedActiveRun?: true;
	readonly supportsAtomicContinuations?: true;

	createConversation(options?: CreateConversationOptions, context?: Context): Promise<ConversationRecord>;

	forkConversation(
		parentId: ConversationId,
		atEntryId: EntryId,
		options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">,
		context?: Context,
	): Promise<ConversationRecord>;

	getConversation(id: ConversationId, context?: Context): Promise<ConversationRecord | undefined>;

	listOwnedConversations?(
		ownerRunId: string,
		limit?: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<ConversationRecord, Cursor>>;

	listConversations(limit?: number, cursor?: Cursor, context?: Context): Promise<Page<ConversationRecord, Cursor>>;

	appendEntries(
		conversationId: ConversationId,
		drafts: readonly EntryDraft[],
		options?: AppendEntriesOptions,
		context?: Context,
	): Promise<readonly EntryRecord[]>;

	getEntry(conversationId: ConversationId, entryId: EntryId, context?: Context): Promise<EntryRecord | undefined>;

	scanEntries(
		query: EntryQuery,
		limit: number,
		cursor?: Cursor,
		context?: Context,
	): Promise<Page<EntryRecord, Cursor>>;

	latestEntryId(conversationId: ConversationId, context?: Context): Promise<EntryId | undefined>;

	findLatestHeadMarker(
		conversationId: ConversationId,
		atOrBeforeEntryId?: EntryId,
		context?: Context,
	): Promise<(EntryRecord & { readonly head: EntryId }) | undefined>;

	getActiveRun(conversationId: ConversationId, context?: Context): Promise<ActiveRunRecord | undefined>;

	clearActiveRun(conversationId: ConversationId, runId: string, context?: Context): Promise<boolean>;

	acknowledgeRunDispatch?(conversationId: ConversationId, runId: string, context?: Context): Promise<boolean>;

	listPendingRunDispatches?(
		context?: Context,
	): Promise<readonly { readonly conversationId: ConversationId; readonly runId: string }[]>;

	admitSubmission(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: AdmitOptions,
		context?: Context,
	): Promise<AdmitResult>;

	/** Optional atomic host-state update and submission admission. Duplicate request IDs skip the update. */
	admitSubmissionWithState?(
		conversationId: ConversationId,
		draft: SubmissionDraft,
		options: AdmitOptions,
		update: (store: SubmissionStateStore) => Promise<void>,
		context?: Context,
	): Promise<AdmitResult>;

	getSubmission(id: SubmissionId, context?: Context): Promise<SubmissionRecord | undefined>;

	abortSubmission(
		id: SubmissionId,
		options?: { readonly conversationId?: ConversationId },
		context?: Context,
	): Promise<"aborted" | "already_placed" | "settled" | "not_found">;

	drainBoundary(
		conversationId: ConversationId,
		options: DrainBoundaryOptions,
		context?: Context,
	): Promise<DrainBoundaryResult>;

	settleRun(conversationId: ConversationId, options: SettleRunOptions, context?: Context): Promise<SettleRunResult>;

	withdrawQueuedSubmissions(
		conversationId: ConversationId,
		reason: "aborted" | "failed",
		context?: Context,
	): Promise<readonly SettledSubmissionRecord[]>;

	getState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		options?: StateReadOptions,
		context?: Context,
	): Promise<T | undefined>;

	/** List distinct state namespaces currently stored on a conversation. */
	listStateNamespaces?(conversationId: ConversationId, context?: Context): Promise<readonly string[]>;

	putState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		value: T,
		options?: StateWriteOptions,
		context?: Context,
	): Promise<void>;

	updateState<T = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: StateUpdater<T>,
		options?: StateWriteOptions,
		context?: Context,
	): Promise<T | undefined>;

	updateStateWithMemo?<T = JsonValue, M = JsonValue>(
		conversationId: ConversationId,
		namespace: string,
		updater: StateUpdater<T>,
		memo: StateMemo<M>,
		options?: { readonly forkPolicy?: ForkStatePolicy },
		context?: Context,
	): Promise<StateMemoResult<T, M>>;

	recordUsage(
		conversationId: ConversationId,
		bucket: "models" | "tools",
		key: string,
		usage: Usage,
		options?: { readonly idempotencyKey?: string },
		context?: Context,
	): Promise<void>;

	getUsage(conversationId: ConversationId, context?: Context): Promise<UsageState>;

	getMemo<T = JsonValue>(scopeKey: string, context?: Context): Promise<T | undefined>;

	putMemo<T = JsonValue>(
		scopeKey: string,
		value: T,
		options?: { readonly ifAbsent?: boolean },
		context?: Context,
	): Promise<T>;

	saveSignal(
		runId: string,
		signal: string,
		key: string,
		payload: JsonValue,
		context?: Context,
	): Promise<"delivered" | "duplicate">;

	consumeSignal<T extends JsonValue = JsonValue>(
		runId: string,
		subscriptions: readonly { readonly signal: string; readonly key: string }[],
		options?: { readonly consumerKey?: string },
		context?: Context,
	): Promise<SignalBufferOutcome<T>>;

	/** Persist a live batched progress checkpoint for an active run (model stream or tool output). */
	putProgress?(
		conversationId: ConversationId,
		runId: string,
		key: string,
		payload: StreamProgressPayload,
		options?: { readonly now?: number },
		context?: Context,
	): Promise<void>;

	/** Read one persisted progress checkpoint by runId and key. */
	getProgress?(
		conversationId: ConversationId,
		runId: string,
		key: string,
		context?: Context,
	): Promise<StreamProgressRecord | undefined>;

	/** List persisted progress checkpoints for a conversation (optionally filtered by runId). */
	listProgress?(
		conversationId: ConversationId,
		options?: { readonly runId?: string },
		context?: Context,
	): Promise<readonly StreamProgressRecord[]>;

	/** Delete one progress checkpoint by key, or all checkpoints for a runId when key is omitted. */
	deleteProgress?(conversationId: ConversationId, runId: string, key?: string, context?: Context): Promise<void>;

	close(context?: Context): Promise<void>;
}
