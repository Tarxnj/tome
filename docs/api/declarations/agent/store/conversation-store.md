# packages/agent/src/store/conversation-store.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/conversation-store.ts`](../../../../../packages/agent/src/store/conversation-store.ts).

## Symbol `AdmitResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L31).

```ts
export type AdmitResult = {
	readonly action: "start_run";
	readonly submission: SubmissionRecord;
	readonly runId: string;
	readonly entry?: EntryRecord;
	readonly drainedEntries?: readonly EntryRecord[];
	readonly drainedSettled?: readonly SettledSubmissionRecord[];
	readonly duplicate: boolean;
} | {
	readonly action: "queued" | "placed" | "done" | "stale";
	readonly submission: SubmissionRecord;
	readonly entry?: EntryRecord;
	readonly duplicate: boolean;
};
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `AppendEntriesOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L94).

```ts
export type AppendEntriesOptions = {
	readonly idempotencyKey?: string;
	readonly now?: number;
	readonly usage?: {
		readonly bucket: "models" | "tools";
		readonly key: string;
		readonly usage: Usage;
	};
	readonly expectedHead?: EntryId | null;
	/** Selection tail for a summary at the start of the batch. Later edits to its prefix prevent the append. */
	readonly summaryTail?: EntryId;
	readonly memo?: {
		readonly scopeKey: string;
		readonly makeValue: (entries: readonly EntryRecord[]) => JsonValue;
	};
};
```

Referenced declarations: [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `ConversationReadStore`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L111).

```ts
export type ConversationReadStore = Pick<ConversationStore, "getConversation" | "scanEntries" | "latestEntryId" | "getEntry" | "getState" | "getUsage" | "getActiveRun" | "getProgress" | "listProgress"> & {
	readonly documents?: DocumentReader;
};
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`DocumentReader`](../documents/document-contracts.md#symbol-documentreader).

## Symbol `ConversationStore`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L146).

<details>
<summary>Declaration</summary>

```ts
export interface ConversationStore {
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
	forkConversation(parentId: ConversationId, atEntryId: EntryId, options?: Pick<CreateConversationOptions, "metadata" | "now" | "ownerRunId" | "idempotencyKey">, context?: Context): Promise<ConversationRecord>;
	getConversation(id: ConversationId, context?: Context): Promise<ConversationRecord | undefined>;
	listOwnedConversations?(ownerRunId: string, limit?: number, cursor?: Cursor, context?: Context): Promise<Page<ConversationRecord, Cursor>>;
	listConversations(limit?: number, cursor?: Cursor, context?: Context): Promise<Page<ConversationRecord, Cursor>>;
	appendEntries(conversationId: ConversationId, drafts: readonly EntryDraft[], options?: AppendEntriesOptions, context?: Context): Promise<readonly EntryRecord[]>;
	getEntry(conversationId: ConversationId, entryId: EntryId, context?: Context): Promise<EntryRecord | undefined>;
	scanEntries(query: EntryQuery, limit: number, cursor?: Cursor, context?: Context): Promise<Page<EntryRecord, Cursor>>;
	latestEntryId(conversationId: ConversationId, context?: Context): Promise<EntryId | undefined>;
	findLatestHeadMarker(conversationId: ConversationId, atOrBeforeEntryId?: EntryId, context?: Context): Promise<(EntryRecord & {
		readonly head: EntryId;
	}) | undefined>;
	getActiveRun(conversationId: ConversationId, context?: Context): Promise<ActiveRunRecord | undefined>;
	clearActiveRun(conversationId: ConversationId, runId: string, context?: Context): Promise<boolean>;
	acknowledgeRunDispatch?(conversationId: ConversationId, runId: string, context?: Context): Promise<boolean>;
	listPendingRunDispatches?(context?: Context): Promise<readonly {
		readonly conversationId: ConversationId;
		readonly runId: string;
	}[]>;
	admitSubmission(conversationId: ConversationId, draft: SubmissionDraft, options: {
		readonly now: number;
		readonly runIdFactory: () => string;
	}, context?: Context): Promise<AdmitResult>;
	/** Optional atomic host-state update and submission admission. Duplicate request IDs skip the update. */
	admitSubmissionWithState?(conversationId: ConversationId, draft: SubmissionDraft, options: {
		readonly now: number;
		readonly runIdFactory: () => string;
	}, update: (store: SubmissionStateStore) => Promise<void>, context?: Context): Promise<AdmitResult>;
	getSubmission(id: SubmissionId, context?: Context): Promise<SubmissionRecord | undefined>;
	abortSubmission(id: SubmissionId, options?: {
		readonly conversationId?: ConversationId;
	}, context?: Context): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions, context?: Context): Promise<DrainBoundaryResult>;
	settleRun(conversationId: ConversationId, options: SettleRunOptions, context?: Context): Promise<SettleRunResult>;
	withdrawQueuedSubmissions(conversationId: ConversationId, reason: "aborted" | "failed", context?: Context): Promise<readonly SettledSubmissionRecord[]>;
	getState<T = JsonValue>(conversationId: ConversationId, namespace: string, options?: {
		readonly atEntryId?: EntryId;
	}, context?: Context): Promise<T | undefined>;
	/** List distinct state namespaces currently stored on a conversation. */
	listStateNamespaces?(conversationId: ConversationId, context?: Context): Promise<readonly string[]>;
	putState<T = JsonValue>(conversationId: ConversationId, namespace: string, value: T, options?: {
		readonly forkPolicy?: ForkStatePolicy;
		readonly idempotencyKey?: string;
	}, context?: Context): Promise<void>;
	updateState<T = JsonValue>(conversationId: ConversationId, namespace: string, updater: (current: T | undefined) => T | undefined, options?: {
		readonly forkPolicy?: ForkStatePolicy;
		readonly idempotencyKey?: string;
	}, context?: Context): Promise<T | undefined>;
	updateStateWithMemo?<T = JsonValue, M = JsonValue>(conversationId: ConversationId, namespace: string, updater: (current: T | undefined) => T | undefined, memo: {
		readonly scopeKey: string;
		readonly value: M;
	}, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<{
		readonly value: T | undefined;
		readonly memo: M;
		readonly created: boolean;
	}>;
	recordUsage(conversationId: ConversationId, bucket: "models" | "tools", key: string, usage: Usage, options?: {
		readonly idempotencyKey?: string;
	}, context?: Context): Promise<void>;
	getUsage(conversationId: ConversationId, context?: Context): Promise<UsageState>;
	getMemo<T = JsonValue>(scopeKey: string, context?: Context): Promise<T | undefined>;
	putMemo<T = JsonValue>(scopeKey: string, value: T, options?: {
		readonly ifAbsent?: boolean;
	}, context?: Context): Promise<T>;
	saveSignal(runId: string, signal: string, key: string, payload: JsonValue, context?: Context): Promise<"delivered" | "duplicate">;
	consumeSignal<T extends JsonValue = JsonValue>(runId: string, subscriptions: readonly {
		readonly signal: string;
		readonly key: string;
	}[], options?: {
		readonly consumerKey?: string;
	}, context?: Context): Promise<SignalBufferOutcome<T>>;
	/** Persist a live batched progress checkpoint for an active run (model stream or tool output). */
	putProgress?(conversationId: ConversationId, runId: string, key: string, payload: StreamProgressPayload, options?: {
		readonly now?: number;
	}, context?: Context): Promise<void>;
	/** Read one persisted progress checkpoint by runId and key. */
	getProgress?(conversationId: ConversationId, runId: string, key: string, context?: Context): Promise<StreamProgressRecord | undefined>;
	/** List persisted progress checkpoints for a conversation (optionally filtered by runId). */
	listProgress?(conversationId: ConversationId, options?: {
		readonly runId?: string;
	}, context?: Context): Promise<readonly StreamProgressRecord[]>;
	/** Delete one progress checkpoint by key, or all checkpoints for a runId when key is omitted. */
	deleteProgress?(conversationId: ConversationId, runId: string, key?: string, context?: Context): Promise<void>;
	close(context?: Context): Promise<void>;
}
```

</details>

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `documents` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L147) |
| `transaction` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L148) |
| `joinTransaction` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L150) |
| `supportsAtomicSubmissionState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L151) |
| `readTransaction` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L152) |
| `subscribeCommits` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L153) |
| `observationSource` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L155) |
| `supportsIdempotentConversationCreation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L156) |
| `supportsIdempotentForks` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L157) |
| `supportsRetainedActiveRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L158) |
| `supportsAtomicContinuations` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L159) |
| `createConversation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L161) |
| `forkConversation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L163) |
| `getConversation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L170) |
| `listOwnedConversations` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L172) |
| `listConversations` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L179) |
| `appendEntries` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L181) |
| `getEntry` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L188) |
| `scanEntries` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L190) |
| `latestEntryId` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L197) |
| `findLatestHeadMarker` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L199) |
| `getActiveRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L205) |
| `clearActiveRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L207) |
| `acknowledgeRunDispatch` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L209) |
| `listPendingRunDispatches` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L211) |
| `admitSubmission` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L215) |
| `admitSubmissionWithState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L223) |
| `getSubmission` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L231) |
| `abortSubmission` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L233) |
| `drainBoundary` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L239) |
| `settleRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L245) |
| `withdrawQueuedSubmissions` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L247) |
| `getState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L253) |
| `listStateNamespaces` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L261) |
| `putState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L263) |
| `updateState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L271) |
| `updateStateWithMemo` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L279) |
| `recordUsage` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L288) |
| `getUsage` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L297) |
| `getMemo` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L299) |
| `putMemo` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L301) |
| `saveSignal` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L308) |
| `consumeSignal` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L316) |
| `putProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L324) |
| `getProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L334) |
| `listProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L342) |
| `deleteProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L349) |
| `close` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L351) |

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`AdmitResult`](conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](conversation-store.md#symbol-appendentriesoptions), [`Context`](../../spine/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationTransaction`](conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](conversation-store.md#symbol-createconversationoptions), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../documents/document-contracts.md#symbol-documentstorage), [`DrainBoundaryOptions`](conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`Page`](../conversations/conversation-records.md#symbol-page), [`SettleRunOptions`](conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../../spine/state/index.md#symbol-snapshotsource), [`StepCommitTransaction`](../../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](conversation-store.md#symbol-submissionstatestore), [`Usage`](../../ai/message-types.md#symbol-usage), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).

## Symbol `ConversationTransaction`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L125).

```ts
export type ConversationTransaction = {
	readonly store: ConversationStore;
	readonly documents: Documents;
	readonly sequence: number;
	readonly scope: ApplicationTransactionScope;
};
```

Referenced declarations: [`ApplicationTransactionScope`](../../core/engine/transactions.md#symbol-applicationtransactionscope), [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`Documents`](../documents/document-service.md#symbol-documents).

## Symbol `CreateConversationOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L133).

```ts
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
```

Referenced declarations: [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonObject`](../../spine/json.md#symbol-jsonobject), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `DrainBoundaryOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L49).

```ts
export type DrainBoundaryOptions = {
	readonly runId: string;
	readonly at: "postTools" | "final";
	readonly steeringMode: QueueMode;
	readonly followUpMode: QueueMode;
	readonly now: number;
	readonly idempotencyKey?: string;
};
```

Referenced declarations: [`QueueMode`](../conversations/conversation-records.md#symbol-queuemode).

## Symbol `DrainBoundaryResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L59).

```ts
export type DrainBoundaryResult = {
	readonly placed: readonly SubmissionRecord[];
	readonly entries: readonly EntryRecord[];
	readonly stale: readonly SettledSubmissionRecord[];
	readonly reset: boolean;
};
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `SettleRunOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L67).

```ts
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
```

Referenced declarations: [`AfterFailedRun`](../conversations/conversation-records.md#symbol-afterfailedrun), [`QueueMode`](../conversations/conversation-records.md#symbol-queuemode), [`SubmissionSettlement`](../conversations/conversation-records.md#symbol-submissionsettlement), [`UserInput`](../conversations/conversation-records.md#symbol-userinput).

## Symbol `SettleRunResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L80).

```ts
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
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `SignalBufferOutcome`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L105).

```ts
export type SignalBufferOutcome<T extends JsonValue = JsonValue> = {
	readonly kind: "signal";
	readonly signal: string;
	readonly key: string;
	readonly value: T;
} | undefined;
```

Referenced declarations: [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `SubmissionStateStore`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L109).

```ts
export type SubmissionStateStore = Pick<ConversationStore, "getState" | "putState" | "updateState">;
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore).
