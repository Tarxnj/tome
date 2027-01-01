# packages/agent/src/store/memory-conversation-store.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/memory-conversation-store.ts`](../../../../../packages/agent/src/store/memory-conversation-store.ts).

## Symbol `MemoryConversationStore`

Kind: class.

[Source declaration](../../../../../packages/agent/src/store/memory-conversation-store.ts#L111).

<details>
<summary>Declaration</summary>

```ts
export declare class MemoryConversationStore implements ConversationStore {
	readonly documents: DocumentStorage;
	readonly supportsRetainedActiveRun = true;
	readonly supportsIdempotentConversationCreation = true;
	readonly supportsIdempotentForks = true;
	readonly supportsAtomicContinuations = true;
	readonly supportsAtomicSubmissionState = true;
	constructor();
	observationSource<T>(read: (store: ConversationReadStore) => Promise<T>): SnapshotSource<T>;
	transaction<T>(callback: (transaction: ConversationTransaction) => Promise<T>): Promise<T>;
	joinTransaction(transaction: StepCommitTransaction): Promise<ConversationTransaction>;
	readTransaction<T>(callback: (store: ConversationReadStore) => Promise<T>): Promise<T>;
	prepareTaskDocumentStart(runId: string, scope: DocumentTerminalScope, options?: {
		readonly restart?: true;
	}): Promise<void>;
	prepareTaskDocumentRetirement(runId: string, scope: DocumentTerminalScope): Promise<void>;
	createConversation(options?: CreateConversationOptions): Promise<ConversationRecord>;
	forkConversation(parentId: ConversationId, atEntryId: EntryId, options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">): Promise<ConversationRecord>;
	getConversation(id: ConversationId): Promise<ConversationRecord | undefined>;
	listOwnedConversations(ownerRunId: string, limit?: number, cursor?: Cursor): Promise<Page<ConversationRecord, Cursor>>;
	listConversations(limit?: number, cursor?: Cursor): Promise<Page<ConversationRecord, Cursor>>;
	appendEntries(conversationId: ConversationId, drafts: readonly EntryDraft[], options?: AppendEntriesOptions): Promise<readonly EntryRecord[]>;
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
	admitSubmissionWithState(conversationId: ConversationId, draft: SubmissionDraft, options: AdmitOptions, update: (store: SubmissionStateStore) => Promise<void>): Promise<AdmitResult>;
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
| `documents` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L112) |
| `supportsRetainedActiveRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L125) |
| `supportsIdempotentConversationCreation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L126) |
| `supportsIdempotentForks` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L127) |
| `supportsAtomicContinuations` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L128) |
| `supportsAtomicSubmissionState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L129) |
| `constructor` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L137) |
| `observationSource` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L165) |
| `transaction` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L248) |
| `joinTransaction` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L265) |
| `readTransaction` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L335) |
| `prepareTaskDocumentStart` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L357) |
| `prepareTaskDocumentRetirement` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L375) |
| `createConversation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L424) |
| `forkConversation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L460) |
| `getConversation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L515) |
| `listOwnedConversations` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L521) |
| `listConversations` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L530) |
| `appendEntries` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L553) |
| `getEntry` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L605) |
| `scanEntries` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L611) |
| `latestEntryId` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L650) |
| `findLatestHeadMarker` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L658) |
| `getActiveRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L666) |
| `clearActiveRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L670) |
| `acknowledgeRunDispatch` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L674) |
| `listPendingRunDispatches` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L678) |
| `admitSubmissionWithState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L682) |
| `admitSubmission` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L710) |
| `getSubmission` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L718) |
| `abortSubmission` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L722) |
| `drainBoundary` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L729) |
| `settleRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L733) |
| `withdrawQueuedSubmissions` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L737) |
| `getState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L744) |
| `listStateNamespaces` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L752) |
| `putState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L756) |
| `updateState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L765) |
| `updateStateWithMemo` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L774) |
| `recordUsage` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L784) |
| `getUsage` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L794) |
| `getMemo` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L798) |
| `putMemo` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L802) |
| `saveSignal` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L806) |
| `consumeSignal` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L810) |
| `putProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L818) |
| `getProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L828) |
| `listProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L832) |
| `deleteProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L839) |
| `close` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L843) |

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`AdmitOptions`](conversation-store.md#symbol-admitoptions), [`AdmitResult`](conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](conversation-store.md#symbol-appendentriesoptions), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`ConversationTransaction`](conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](conversation-store.md#symbol-createconversationoptions), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../documents/document-contracts.md#symbol-documentstorage), [`DocumentTerminalScope`](../documents/document-contracts.md#symbol-documentterminalscope), [`DrainBoundaryOptions`](conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`Page`](../conversations/conversation-records.md#symbol-page), [`SettleRunOptions`](conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../../kit/state/index.md#symbol-snapshotsource), [`StateMemo`](conversation-store.md#symbol-statememo), [`StateMemoResult`](conversation-store.md#symbol-statememoresult), [`StateReadOptions`](conversation-store.md#symbol-statereadoptions), [`StateUpdater`](conversation-store.md#symbol-stateupdater), [`StateWriteOptions`](conversation-store.md#symbol-statewriteoptions), [`StepCommitTransaction`](../../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](conversation-store.md#symbol-submissionstatestore), [`Usage`](../../ai/message-types.md#symbol-usage), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).
