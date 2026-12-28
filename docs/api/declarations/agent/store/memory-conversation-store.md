# packages/agent/src/store/memory-conversation-store.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/memory-conversation-store.ts`](../../../../../packages/agent/src/store/memory-conversation-store.ts).

## Symbol `MemoryConversationStore`

Kind: class.

[Source declaration](../../../../../packages/agent/src/store/memory-conversation-store.ts#L105).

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
	admitSubmissionWithState(conversationId: ConversationId, draft: SubmissionDraft, options: {
		readonly now: number;
		readonly runIdFactory: () => string;
	}, update: (store: SubmissionStateStore) => Promise<void>): Promise<AdmitResult>;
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
| `documents` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L106) |
| `supportsRetainedActiveRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L119) |
| `supportsIdempotentConversationCreation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L120) |
| `supportsIdempotentForks` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L121) |
| `supportsAtomicContinuations` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L122) |
| `supportsAtomicSubmissionState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L123) |
| `constructor` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L131) |
| `observationSource` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L159) |
| `transaction` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L242) |
| `joinTransaction` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L259) |
| `readTransaction` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L329) |
| `prepareTaskDocumentStart` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L351) |
| `prepareTaskDocumentRetirement` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L369) |
| `createConversation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L418) |
| `forkConversation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L454) |
| `getConversation` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L509) |
| `listOwnedConversations` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L515) |
| `listConversations` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L524) |
| `appendEntries` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L547) |
| `getEntry` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L592) |
| `scanEntries` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L598) |
| `latestEntryId` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L637) |
| `findLatestHeadMarker` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L645) |
| `getActiveRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L653) |
| `clearActiveRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L657) |
| `acknowledgeRunDispatch` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L661) |
| `listPendingRunDispatches` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L665) |
| `admitSubmissionWithState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L669) |
| `admitSubmission` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L697) |
| `getSubmission` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L705) |
| `abortSubmission` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L709) |
| `drainBoundary` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L716) |
| `settleRun` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L720) |
| `withdrawQueuedSubmissions` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L724) |
| `getState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L731) |
| `listStateNamespaces` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L739) |
| `putState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L743) |
| `updateState` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L752) |
| `updateStateWithMemo` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L761) |
| `recordUsage` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L771) |
| `getUsage` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L781) |
| `getMemo` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L785) |
| `putMemo` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L789) |
| `saveSignal` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L793) |
| `consumeSignal` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L797) |
| `putProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L805) |
| `getProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L815) |
| `listProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L819) |
| `deleteProgress` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L826) |
| `close` | [Source](../../../../../packages/agent/src/store/memory-conversation-store.ts#L830) |

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`AdmitResult`](conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](conversation-store.md#symbol-appendentriesoptions), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`ConversationTransaction`](conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](conversation-store.md#symbol-createconversationoptions), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../documents/document-contracts.md#symbol-documentstorage), [`DocumentTerminalScope`](../documents/document-contracts.md#symbol-documentterminalscope), [`DrainBoundaryOptions`](conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`Page`](../conversations/conversation-records.md#symbol-page), [`SettleRunOptions`](conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../../spine/state/index.md#symbol-snapshotsource), [`StepCommitTransaction`](../../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](conversation-store.md#symbol-submissionstatestore), [`Usage`](../../ai/message-types.md#symbol-usage), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).
