# packages/agent/src/store/sqlite/conversation-store.ts

[API index](../../../../README.md)

Source: [`packages/agent/src/store/sqlite/conversation-store.ts`](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts).

## Symbol `SqliteConversationStore`

Kind: class.

[Source declaration](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L144).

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
	get readOnly(): boolean;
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
	admitSubmissionWithState(conversationId: ConversationId, draft: SubmissionDraft, options: AdmitOptions, update: (store: SubmissionStateStore) => Promise<void>): Promise<AdmitResult>;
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
	admitSubmission(conversationId: ConversationId, draft: SubmissionDraft, options: AdmitOptions): Promise<AdmitResult>;
	getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined>;
	abortSubmission(id: SubmissionId, options?: {
		readonly conversationId?: ConversationId;
	}): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult>;
	settleRun(conversationId: ConversationId, options: SettleRunOptions): Promise<SettleRunResult>;
	withdrawQueuedSubmissions(conversationId: ConversationId, reason: "aborted" | "failed"): Promise<readonly SettledSubmissionRecord[]>;
	getState<T = JsonValue>(conversationId: ConversationId, namespace: string, options?: StateReadOptions): Promise<T | undefined>;
	listStateNamespaces(conversationId: ConversationId): Promise<readonly string[]>;
	putState<T = JsonValue>(conversationId: ConversationId, namespace: string, value: T, options?: StateWriteOptions): Promise<void>;
	updateState<T = JsonValue>(conversationId: ConversationId, namespace: string, updater: StateUpdater<T>, options?: StateWriteOptions): Promise<T | undefined>;
	updateStateWithMemo<T = JsonValue, M = JsonValue>(conversationId: ConversationId, namespace: string, updater: StateUpdater<T>, memo: StateMemo<M>, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}): Promise<StateMemoResult<T, M>>;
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
| `documents` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L145) |
| `supportsRetainedActiveRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L147) |
| `supportsIdempotentConversationCreation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L148) |
| `supportsIdempotentForks` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L149) |
| `supportsAtomicContinuations` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L150) |
| `supportsAtomicSubmissionState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L151) |
| `open` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L197) |
| `observationSource` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L233) |
| `subscribeCommits` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L253) |
| `readOnly` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L264) |
| `readTransaction` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L332) |
| `transaction` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L351) |
| `joinTransaction` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L402) |
| `prepareTaskDocumentStart` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L443) |
| `prepareTaskDocumentRetirement` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L454) |
| `admitSubmissionWithState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L461) |
| `getConversationIdByCreationKey` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L542) |
| `createConversation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L575) |
| `forkConversation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L618) |
| `getConversation` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L692) |
| `listOwnedConversations` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L697) |
| `listConversations` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L706) |
| `appendEntries` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L727) |
| `getEntry` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L788) |
| `scanEntries` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L792) |
| `latestEntryId` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L796) |
| `findLatestHeadMarker` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L800) |
| `getActiveRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L807) |
| `clearActiveRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L811) |
| `acknowledgeRunDispatch` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L815) |
| `listPendingRunDispatches` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L819) |
| `admitSubmission` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L823) |
| `getSubmission` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L831) |
| `abortSubmission` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L835) |
| `drainBoundary` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L842) |
| `settleRun` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L846) |
| `withdrawQueuedSubmissions` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L850) |
| `getState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L857) |
| `listStateNamespaces` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L865) |
| `putState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L869) |
| `updateState` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L878) |
| `updateStateWithMemo` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L887) |
| `recordUsage` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L897) |
| `getUsage` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L907) |
| `getMemo` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L911) |
| `putMemo` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L915) |
| `saveSignal` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L919) |
| `consumeSignal` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L923) |
| `putProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L931) |
| `getProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L941) |
| `listProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L945) |
| `deleteProgress` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L952) |
| `close` | [Source](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L956) |

Referenced declarations: [`ActiveRunRecord`](../../conversations/conversation-records.md#symbol-activerunrecord), [`AdmitOptions`](../conversation-store.md#symbol-admitoptions), [`AdmitResult`](../conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](../conversation-store.md#symbol-appendentriesoptions), [`ConversationId`](../../conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](../conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationStore`](../conversation-store.md#symbol-conversationstore), [`ConversationTransaction`](../conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](../conversation-store.md#symbol-createconversationoptions), [`Cursor`](../../conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../../documents/document-contracts.md#symbol-documentstorage), [`DocumentTerminalScope`](../../documents/document-contracts.md#symbol-documentterminalscope), [`DrainBoundaryOptions`](../conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](../conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../../kit/json.md#symbol-jsonvalue), [`Page`](../../conversations/conversation-records.md#symbol-page), [`SettleRunOptions`](../conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](../conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](../conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../../../kit/state/index.md#symbol-snapshotsource), [`SqliteDatabase`](../../../kit/sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../../../kit/sqlite/database.md#symbol-sqliteexecutor), [`SqliteStoreOptions`](conversation-store.md#symbol-sqlitestoreoptions), [`StateMemo`](../conversation-store.md#symbol-statememo), [`StateMemoResult`](../conversation-store.md#symbol-statememoresult), [`StateReadOptions`](../conversation-store.md#symbol-statereadoptions), [`StateUpdater`](../conversation-store.md#symbol-stateupdater), [`StateWriteOptions`](../conversation-store.md#symbol-statewriteoptions), [`StepCommitTransaction`](../../../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../../conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](../conversation-store.md#symbol-submissionstatestore), [`Usage`](../../../ai/message-types.md#symbol-usage), [`UsageState`](../../conversations/conversation-records.md#symbol-usagestate).

## Symbol `SqliteStoreOptions`

Kind: type.

[Source declaration](../../../../../../packages/agent/src/store/sqlite/conversation-store.ts#L136).

```ts
export type SqliteStoreOptions = {
	readonly prefix?: string;
	readonly ownsDb?: boolean;
	/** Validate existing state and reject mutation; the writer must have installed observation metadata. */
	readonly readOnly?: boolean;
};
```
