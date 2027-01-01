# packages/agent/src/store/conversation-store.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/conversation-store.ts`](../../../../../packages/agent/src/store/conversation-store.ts).

## Symbol `AdmitOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L31).

```ts
export type AdmitOptions = {
	readonly now: number;
	readonly runIdFactory: () => string;
};
```

## Symbol `AdmitResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L49).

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

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L112).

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

Referenced declarations: [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `ConversationReadStore`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L129).

```ts
export type ConversationReadStore = Pick<ConversationStore, "getConversation" | "scanEntries" | "latestEntryId" | "getEntry" | "getState" | "getUsage" | "getActiveRun" | "getProgress" | "listProgress"> & {
	readonly documents?: DocumentReader;
};
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`DocumentReader`](../documents/document-contracts.md#symbol-documentreader).

## Symbol `ConversationStore`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L164).

<details>
<summary>Declaration</summary>

```ts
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
	admitSubmission(conversationId: ConversationId, draft: SubmissionDraft, options: AdmitOptions, context?: Context): Promise<AdmitResult>;
	/** Optional atomic host-state update and submission admission. Duplicate request IDs skip the update. */
	admitSubmissionWithState?(conversationId: ConversationId, draft: SubmissionDraft, options: AdmitOptions, update: (store: SubmissionStateStore) => Promise<void>, context?: Context): Promise<AdmitResult>;
	getSubmission(id: SubmissionId, context?: Context): Promise<SubmissionRecord | undefined>;
	abortSubmission(id: SubmissionId, options?: {
		readonly conversationId?: ConversationId;
	}, context?: Context): Promise<"aborted" | "already_placed" | "settled" | "not_found">;
	drainBoundary(conversationId: ConversationId, options: DrainBoundaryOptions, context?: Context): Promise<DrainBoundaryResult>;
	settleRun(conversationId: ConversationId, options: SettleRunOptions, context?: Context): Promise<SettleRunResult>;
	withdrawQueuedSubmissions(conversationId: ConversationId, reason: "aborted" | "failed", context?: Context): Promise<readonly SettledSubmissionRecord[]>;
	getState<T = JsonValue>(conversationId: ConversationId, namespace: string, options?: StateReadOptions, context?: Context): Promise<T | undefined>;
	/** List distinct state namespaces currently stored on a conversation. */
	listStateNamespaces?(conversationId: ConversationId, context?: Context): Promise<readonly string[]>;
	putState<T = JsonValue>(conversationId: ConversationId, namespace: string, value: T, options?: StateWriteOptions, context?: Context): Promise<void>;
	updateState<T = JsonValue>(conversationId: ConversationId, namespace: string, updater: StateUpdater<T>, options?: StateWriteOptions, context?: Context): Promise<T | undefined>;
	updateStateWithMemo?<T = JsonValue, M = JsonValue>(conversationId: ConversationId, namespace: string, updater: StateUpdater<T>, memo: StateMemo<M>, options?: {
		readonly forkPolicy?: ForkStatePolicy;
	}, context?: Context): Promise<StateMemoResult<T, M>>;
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
| `readOnly` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L166) |
| `documents` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L167) |
| `transaction` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L168) |
| `joinTransaction` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L170) |
| `supportsAtomicSubmissionState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L171) |
| `readTransaction` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L172) |
| `subscribeCommits` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L173) |
| `observationSource` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L175) |
| `supportsIdempotentConversationCreation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L176) |
| `supportsIdempotentForks` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L177) |
| `supportsRetainedActiveRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L178) |
| `supportsAtomicContinuations` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L179) |
| `createConversation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L181) |
| `forkConversation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L183) |
| `getConversation` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L190) |
| `listOwnedConversations` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L192) |
| `listConversations` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L199) |
| `appendEntries` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L201) |
| `getEntry` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L208) |
| `scanEntries` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L210) |
| `latestEntryId` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L217) |
| `findLatestHeadMarker` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L219) |
| `getActiveRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L225) |
| `clearActiveRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L227) |
| `acknowledgeRunDispatch` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L229) |
| `listPendingRunDispatches` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L231) |
| `admitSubmission` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L235) |
| `admitSubmissionWithState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L243) |
| `getSubmission` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L251) |
| `abortSubmission` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L253) |
| `drainBoundary` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L259) |
| `settleRun` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L265) |
| `withdrawQueuedSubmissions` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L267) |
| `getState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L273) |
| `listStateNamespaces` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L281) |
| `putState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L283) |
| `updateState` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L291) |
| `updateStateWithMemo` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L299) |
| `recordUsage` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L308) |
| `getUsage` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L317) |
| `getMemo` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L319) |
| `putMemo` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L321) |
| `saveSignal` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L328) |
| `consumeSignal` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L336) |
| `putProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L344) |
| `getProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L354) |
| `listProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L362) |
| `deleteProgress` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L369) |
| `close` | [Source](../../../../../packages/agent/src/store/conversation-store.ts#L371) |

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`AdmitOptions`](conversation-store.md#symbol-admitoptions), [`AdmitResult`](conversation-store.md#symbol-admitresult), [`AppendEntriesOptions`](conversation-store.md#symbol-appendentriesoptions), [`Context`](../../kit/context/index.md#symbol-context), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`ConversationReadStore`](conversation-store.md#symbol-conversationreadstore), [`ConversationRecord`](../conversations/conversation-records.md#symbol-conversationrecord), [`ConversationTransaction`](conversation-store.md#symbol-conversationtransaction), [`CreateConversationOptions`](conversation-store.md#symbol-createconversationoptions), [`Cursor`](../conversations/conversation-records.md#symbol-cursor), [`DocumentStorage`](../documents/document-contracts.md#symbol-documentstorage), [`DrainBoundaryOptions`](conversation-store.md#symbol-drainboundaryoptions), [`DrainBoundaryResult`](conversation-store.md#symbol-drainboundaryresult), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryQuery`](../conversations/conversation-records.md#symbol-entryquery), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`Page`](../conversations/conversation-records.md#symbol-page), [`SettleRunOptions`](conversation-store.md#symbol-settlerunoptions), [`SettleRunResult`](conversation-store.md#symbol-settlerunresult), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SignalBufferOutcome`](conversation-store.md#symbol-signalbufferoutcome), [`SnapshotSource`](../../kit/state/index.md#symbol-snapshotsource), [`StateMemo`](conversation-store.md#symbol-statememo), [`StateMemoResult`](conversation-store.md#symbol-statememoresult), [`StateReadOptions`](conversation-store.md#symbol-statereadoptions), [`StateUpdater`](conversation-store.md#symbol-stateupdater), [`StateWriteOptions`](conversation-store.md#symbol-statewriteoptions), [`StepCommitTransaction`](../../core/engine/durable-engine.md#symbol-stepcommittransaction), [`StreamProgressPayload`](../conversations/conversation-records.md#symbol-streamprogresspayload), [`StreamProgressRecord`](../conversations/conversation-records.md#symbol-streamprogressrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord), [`SubmissionStateStore`](conversation-store.md#symbol-submissionstatestore), [`Usage`](../../ai/message-types.md#symbol-usage), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).

## Symbol `ConversationTransaction`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L143).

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

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L151).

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

Referenced declarations: [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy), [`JsonObject`](../../kit/json.md#symbol-jsonobject), [`JsonValue`](../../kit/json.md#symbol-jsonvalue).

## Symbol `DrainBoundaryOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L67).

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

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L77).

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

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L85).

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

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L98).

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

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L123).

```ts
export type SignalBufferOutcome<T extends JsonValue = JsonValue> = {
	readonly kind: "signal";
	readonly signal: string;
	readonly key: string;
	readonly value: T;
} | undefined;
```

Referenced declarations: [`JsonValue`](../../kit/json.md#symbol-jsonvalue).

## Symbol `StateMemo`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L43).

```ts
export type StateMemo<M> = {
	readonly scopeKey: string;
	readonly value: M;
};
```

## Symbol `StateMemoResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L46).

```ts
export type StateMemoResult<T, M> = {
	readonly value: T | undefined;
	readonly memo: M;
	readonly created: boolean;
};
```

## Symbol `StateReadOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L34).

```ts
export type StateReadOptions = {
	readonly atEntryId?: EntryId;
};
```

Referenced declarations: [`EntryId`](../conversations/record-ids.md#symbol-entryid).

## Symbol `StateUpdater`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L40).

```ts
export type StateUpdater<T> = (current: T | undefined) => T | undefined;
```

## Symbol `StateWriteOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L37).

```ts
export type StateWriteOptions = {
	readonly forkPolicy?: ForkStatePolicy;
	readonly idempotencyKey?: string;
};
```

Referenced declarations: [`ForkStatePolicy`](../conversations/conversation-records.md#symbol-forkstatepolicy).

## Symbol `SubmissionStateStore`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/conversation-store.ts#L127).

```ts
export type SubmissionStateStore = Pick<ConversationStore, "getState" | "putState" | "updateState">;
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore).
