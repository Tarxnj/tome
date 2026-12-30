# packages/agent/src/store/sqlite/conversation-store.ts

[API index](../../../../README.md)

Source: [`packages/agent/src/store/sqlite/conversation-store.ts`](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts).

## Symbol `SqliteConversationStore`

Kind: class.

[Source declaration](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L138).

<details>
<summary>Declaration</summary>

```ts
export declare class SqliteConversationStore implements ConversationStore {
	readonly documents: DocumentStorage;
	readonly supportsRetainedActiveRun = true;
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;
	static open(db: SqliteDatabase, options?: SqliteStoreOptions): Promise<SqliteConversationStore>;
	observationSource<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T>;
	subscribeCommits(listener: () => void): () => void;
	readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T>;
	/** Commit host SQL and conversation operations together. Use only the supplied handles in the callback. */
	transaction<T>(callback: (transaction: ConversationTransaction & {
		readonly sql: SqliteExecutor;
	}) => Promise<T>): Promise<T>;
	joinTransaction(transaction: StepCommitTransaction): Promise<ConversationTransaction & {
		readonly sql: SqliteExecutor;
	}>;
	prepareTaskDocumentStart(runId: string, scope: DocumentTerminalScope, options?: {
		readonly restart?: true;
	}): Promise<void>;
	prepareTaskDocumentRetirement(runId: string, scope: DocumentTerminalScope): Promise<void>;
	admitSubmissionWithState(conversationId: ConversationId, draft: SubmissionDraft, options: {
		readonly now: number;
		readonly runIdFactory: () => string;
	}, update: (store: SubmissionStateStore) => Promise<void>): Promise<AdmitResult>;
	/** Find the ID already assigned to a creation key without starting a new conversation. */
	getConversationIdByCreationKey(key: string): Promise<ConversationId | undefined>;
	createConversation(input?: CreateConversationOptions): Promise<ConversationRecord>;
	forkConversation(parentId: ConversationId, atEntryId: EntryId, input?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">): Promise<ConversationRecord>;
	getConversation(id: ConversationId): Promise<ConversationRecord | undefined>;
	listOwnedConversations(ownerRunId: string, limit?: number, cursor?: Cursor): Promise<Page<ConversationRecord, Cursor>>;
	listConversations(limit?: number, cursor?: Cursor): Promise<Page<ConversationRecord, Cursor>>;
	appendEntries(conversationId: ConversationId, entriesToAppend: readonly EntryDraft[], input?: AppendEntriesOptions): Promise<readonly EntryRecord[]>;
	getEntry(conversationId: ConversationId, entryId: EntryId): Promise<EntryRecord | undefined>;
	scanEntries(query: EntryQuery, limit: number, cursor?: Cursor): Promise<Page<EntryRecord, Cursor>>;
	latestEntryId(conversationId: ConversationId): Promise<EntryId | undefined>;
	findLatestHeadMarker(conversationId: ConversationId, atOrBeforeEntryId?: EntryId): Promise<(EntryRecord & {
		readonly head: EntryId;
	}) | undefined>;
	getActiveRun(conversationId: ConversationId): Promise<ActiveRunRecord | undefined>;
	clearActiveRun(conversationId: ConversationId, runId: string): Promise<boolean>;
	acknowledgeRunDispatch(conversationId: ConversationId, runId: string): Promise<boolean>;
	listPendingRunDispatches(): Promise<readonly {
		readonly conversationId: ConversationId;
		readonly runId: string;
	}[]>;
	admitSubmission(conversationId: ConversationId, draft: SubmissionDraft, options: {
		readonly now: number;
		readonly runIdFactory: () => string;
	}): Promise<AdmitResult>;
	getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined>;
	abortSubmission(id: SubmissionId, options?: {
		readonly conversationId?: ConversationId;
	}): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult>;
	settleRun(conversationId: ConversationId, options: SettleRunOptions): Promise<SettleRunResult>;
	withdrawQueuedSubmissions(conversationId: ConversationId, reason: "aborted" | "failed"): Promise<readonly SettledSubmissionRecord[]>;
	getState<T = JsonValue>(conversationId: ConversationId, namespace: string, options?: {
		readonly atEntryId?: EntryId;
	}): Promise<T | undefined>;
	listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]>;
	putState<T = JsonValue>(conversationId: ConversationId, namespace: string, value: T, options?: {
		readonly forkPolicy?: ForkStatePolicy;
		readonly idempotencyKey?: string;
	}): Promise<void>;
	updateState<T = JsonValue>(conversationId: ConversationId, namespace: string, updater: (current: T | undefined) => T | undefined, options?: {
		readonly forkPolicy?: ForkStatePolicy;
		readonly idempotencyKey?: string;
	}): Promise<T | undefined>;
	updateStateWithMemo<T = JsonValue, M = JsonValue>(conversationId: ConversationId, namespace: string, updater: (current: T | undefined) => T | undefined, memo: {
		readonly scopeKey: string;
		readonly value: M;
	}, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}): Promise<{
		readonly value: T | undefined;
		readonly memo: M;
		readonly created: boolean;
	}>;
	recordUsage(conversationId: ConversationId, bucket: "models" | "tools", key: string, usage: Usage, options?: {
		readonly idempotencyKey?: string;
	}): Promise<void>;
	getUsage(conversationId: ConversationId): Promise<UsageState>;
	getMemo<T = JsonValue>(scopeKey: string): Promise<T | undefined>;
	putMemo<T = JsonValue>(scopeKey: string, value: T, options?: {
		readonly ifAbsent?: boolean;
	}): Promise<T>;
	saveSignal(runId: string, signal: string, key: string, payload: JsonValue): Promise<"delivered" | "duplicate">;
	consumeSignal<T extends JsonValue = JsonValue>(runId: string, subscriptions: readonly {
		readonly signal: string;
		readonly key: string;
	}[], options?: {
		readonly consumerKey?: string;
	}): Promise<SignalBufferOutcome<T>>;
	putProgress(conversationId: ConversationId, runId: string, key: string, payload: StreamProgressPayload, options?: {
		readonly now?: number;
	}): Promise<void>;
	getProgress(conversationId: ConversationId, runId: string, key: string): Promise<StreamProgressRecord | undefined>;
	listProgress(conversationId: ConversationId, options?: {
		readonly runId?: string;
	}): Promise<readonly StreamProgressRecord[]>;
	deleteProgress(conversationId: ConversationId, runId: string, key?: string): Promise<void>;
	close(): Promise<void>;
}
```

</details>

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `documents` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L139) |
| `supportsRetainedActiveRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L141) |
| `supportsIdempotentConversationCreation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L142) |
| `supportsIdempotentForks` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L143) |
| `supportsAtomicContinuations` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L144) |
| `supportsAtomicSubmissionState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L145) |
| `open` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L191) |
| `observationSource` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L227) |
| `subscribeCommits` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L247) |
| `readTransaction` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L323) |
| `transaction` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L342) |
| `joinTransaction` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L394) |
| `prepareTaskDocumentStart` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L436) |
| `prepareTaskDocumentRetirement` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L447) |
| `admitSubmissionWithState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L454) |
| `getConversationIdByCreationKey` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L535) |
| `createConversation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L568) |
| `forkConversation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L611) |
| `getConversation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L685) |
| `listOwnedConversations` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L690) |
| `listConversations` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L699) |
| `appendEntries` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L720) |
| `getEntry` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L781) |
| `scanEntries` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L785) |
| `latestEntryId` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L789) |
| `findLatestHeadMarker` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L793) |
| `getActiveRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L800) |
| `clearActiveRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L804) |
| `acknowledgeRunDispatch` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L808) |
| `listPendingRunDispatches` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L812) |
| `admitSubmission` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L816) |
| `getSubmission` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L824) |
| `abortSubmission` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L828) |
| `drainBoundary` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L835) |
| `settleRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L839) |
| `withdrawQueuedSubmissions` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L843) |
| `getState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L850) |
| `listStateNamespaces` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L858) |
| `putState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L862) |
| `updateState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L871) |
| `updateStateWithMemo` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L880) |
| `recordUsage` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L890) |
| `getUsage` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L900) |
| `getMemo` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L904) |
| `putMemo` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L908) |
| `saveSignal` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L912) |
| `consumeSignal` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L916) |
| `putProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L924) |
| `getProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L934) |
| `listProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L938) |
| `deleteProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L945) |
| `close` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L949) |

Referenced declarations: [`ActiveRunRecord`](../../conversations/conversation-records.md#symbol-activerunrecord), [`AdmitResult`](../conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](../conversation-store.md#symbol-appendentriesoptions), [`ConversationId`](../../conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](../conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationStore`](../conversation-store.md#symbol-conversationstore), [`ConversationTransaction`](../conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](../conversation-store.md#symbol-createconversationoptions), [`Cursor`](../../conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../../documents/document-contracts.md#symbol-documentstorage), [`DocumentTerminalScope`](../../documents/document-contracts.md#symbol-documentterminalscope), [`DrainBoundaryOptions`](../conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](../conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../../kit/json.md#symbol-jsonvalue), [`Page`](../../conversations/conversation-records.md#symbol-page), [`SettleRunOptions`](../conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](../conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](../conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../../../kit/state/index.md#symbol-snapshotsource), [`SqliteDatabase`](../../../kit/sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../../../kit/sqlite/database.md#symbol-sqliteexecutor), [`SqliteStoreOptions`](conversation-store.md#symbol-sqlitestoreoptions), [`StepCommitTransaction`](../../../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../../conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](../conversation-store.md#symbol-submissionstatestore), [`Usage`](../../../ai/message-types.md#symbol-usage), [`UsageState`](../../conversations/conversation-records.md#symbol-usagestate).

## Symbol `SqliteStoreOptions`

Kind: type.

[Source declaration](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L130).

```ts
export type SqliteStoreOptions = {
	readonly prefix?: string;
	readonly ownsDb?: boolean;
	/** Validate existing state and reject mutation; the writer must have installed observation metadata. */
	readonly readOnly?: boolean;
};
```
