# packages/engine-postgres/src/conversation-store.ts

[API index](../../README.md)

Source: [`packages/engine-postgres/src/conversation-store.ts`](../../../../packages/engine-postgres/src/conversation-store.ts).

## Symbol `PostgresConversationStore`

Kind: class.

[Source declaration](../../../../packages/engine-postgres/src/conversation-store.ts#L139).

<details>
<summary>Declaration</summary>

```ts
export declare class PostgresConversationStore implements ConversationStore {
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsRetainedActiveRun = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;
	readonly documents: DocumentStorage;
	static open(db: PostgresDatabase, options?: PostgresStoreOptions): Promise<PostgresConversationStore>;
	transaction<T>(callback: (tx: ConversationTransaction) => Promise<T>): Promise<T>;
	joinTransaction({ scope }: StepCommitTransaction): Promise<ConversationTransaction>;
	prepareTaskDocumentStart(runId: string, scope: RunTerminalScope, options?: {
		readonly restart?: boolean;
	}): Promise<void>;
	prepareTaskDocumentRetirement(runId: string, scope: RunTerminalScope): Promise<void>;
	subscribeCommits(listener: () => void): () => void;
	observationSource<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T>;
	readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T>;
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
	admitSubmissionWithState(conversationId: ConversationId, draft: SubmissionDraft, options: {
		readonly now: number;
		readonly runIdFactory: () => string;
	}, update: (store: SubmissionStateStore) => Promise<void>): Promise<AdmitResult>;
	getSubmission(id: SubmissionId): Promise<SubmissionRecord | undefined>;
	abortSubmission(id: SubmissionId, options?: {
		readonly conversationId?: ConversationId;
	}): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions): Promise<DrainBoundaryResult>;
	settleRun(conversationId: ConversationId, rawOptions: SettleRunOptions): Promise<SettleRunResult>;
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
	/** When idle, prune memos and retry keys after `maxAgeMs` (default 7 days). Keep creation and fork keys. */
	pruneMaintenanceData(options?: {
		readonly maxAgeMs?: number;
		readonly now?: number;
	}): Promise<{
		readonly memosDeleted: number;
		readonly idempotencyDeleted: number;
	}>;
	close(): Promise<void>;
}
```

</details>

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `supportsIdempotentConversationCreation` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L140) |
| `supportsIdempotentForks` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L141) |
| `supportsRetainedActiveRun` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L142) |
| `supportsAtomicContinuations` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L143) |
| `supportsAtomicSubmissionState` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L144) |
| `documents` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L154) |
| `open` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L188) |
| `transaction` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L195) |
| `joinTransaction` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L202) |
| `prepareTaskDocumentStart` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L218) |
| `prepareTaskDocumentRetirement` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L235) |
| `subscribeCommits` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L249) |
| `observationSource` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L256) |
| `readTransaction` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L420) |
| `createConversation` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L504) |
| `forkConversation` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L553) |
| `getConversation` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L618) |
| `listOwnedConversations` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L624) |
| `listConversations` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L633) |
| `appendEntries` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L654) |
| `getEntry` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L709) |
| `scanEntries` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L728) |
| `latestEntryId` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L733) |
| `findLatestHeadMarker` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L737) |
| `getActiveRun` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L744) |
| `clearActiveRun` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L748) |
| `acknowledgeRunDispatch` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L752) |
| `listPendingRunDispatches` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L756) |
| `admitSubmission` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L775) |
| `admitSubmissionWithState` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L783) |
| `getSubmission` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L792) |
| `abortSubmission` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L796) |
| `drainBoundary` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L803) |
| `settleRun` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L807) |
| `withdrawQueuedSubmissions` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L811) |
| `getState` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L818) |
| `listStateNamespaces` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L826) |
| `putState` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L830) |
| `updateState` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L839) |
| `updateStateWithMemo` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L848) |
| `recordUsage` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L858) |
| `getUsage` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L868) |
| `getMemo` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L872) |
| `putMemo` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L876) |
| `saveSignal` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L880) |
| `consumeSignal` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L884) |
| `putProgress` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L892) |
| `getProgress` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L902) |
| `listProgress` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L906) |
| `deleteProgress` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L913) |
| `pruneMaintenanceData` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L918) |
| `close` | [Source](../../../../packages/engine-postgres/src/conversation-store.ts#L925) |

Referenced declarations: [`ActiveRunRecord`](../agent/conversations/conversation-records.md#symbol-activerunrecord), [`AdmitResult`](../agent/store/conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](../agent/store/conversation-store.md#symbol-appendentriesoptions), [`ConversationId`](../agent/conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](../agent/store/conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../agent/conversations/conversation-records.md#symbol-conversationrecord), [`ConversationStore`](../agent/store/conversation-store.md#symbol-conversationstore), [`ConversationTransaction`](../agent/store/conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](../agent/store/conversation-store.md#symbol-createconversationoptions), [`Cursor`](../agent/conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../agent/documents/document-contracts.md#symbol-documentstorage), [`DrainBoundaryOptions`](../agent/store/conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](../agent/store/conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../agent/conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../agent/conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../agent/conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../agent/conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../agent/conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../kit/json.md#symbol-jsonvalue), [`Page`](../agent/conversations/conversation-records.md#symbol-page), [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresStoreOptions`](conversation-store.md#symbol-postgresstoreoptions), [`RunTerminalScope`](../core/engine/durable-engine.md#symbol-runterminalscope), [`SettleRunOptions`](../agent/store/conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](../agent/store/conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../agent/conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](../agent/store/conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../kit/state/index.md#symbol-snapshotsource), [`StepCommitTransaction`](../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../agent/conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../agent/conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../agent/conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../agent/conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../agent/conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](../agent/store/conversation-store.md#symbol-submissionstatestore), [`Usage`](../ai/message-types.md#symbol-usage), [`UsageState`](../agent/conversations/conversation-records.md#symbol-usagestate).

## Symbol `PostgresStoreOptions`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/conversation-store.ts#L125).

```ts
export type PostgresStoreOptions = {
	readonly prefix?: string;
	readonly ownsDb?: boolean;
};
```
