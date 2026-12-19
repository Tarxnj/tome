# packages/agent/src/store/submission-admission.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/submission-admission.ts`](../../../../../packages/agent/src/store/submission-admission.ts).

## Symbol `Admission`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L238).

```ts
type Admission = {
	conversationId: ConversationId;
	id: SubmissionId;
	draft: SubmissionDraft;
	active: ActiveRunRecord | undefined;
	now: number;
	runIdFactory(): string;
	allocateRunId: "beforeInput" | "afterInput";
	queued(): Promise<SubmissionRecord[]>;
	head(): Promise<EntryRecord | undefined>;
	append(entry: EntryDraft): Promise<EntryRecord>;
	insert(record: SubmissionRecord): Promise<void>;
	update(record: SubmissionRecord): Promise<void>;
	activate(run: ActiveRunRecord): Promise<void>;
};
```

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `addUsage`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L129).

```ts
export declare function addUsage(base: Usage | undefined, delta: Usage): Usage;
```

Referenced declarations: [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `admitNewSubmission`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L255).

```ts
export declare function admitNewSubmission(tx: Admission): Promise<AdmitResult>;
```

Referenced declarations: [`Admission`](submission-admission.md#symbol-admission), [`AdmitResult`](conversation-store.md#symbol-admitresult).

## Symbol `blocksContinuation`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L103).

```ts
export declare function blocksContinuation(submission: SubmissionRecord): boolean;
```

Referenced declarations: [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `buildInputEntry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L176).

```ts
export declare function buildInputEntry(draft: Extract<SubmissionDraft, {
	type: "input";
}>, now: number): EntryDraft;
```

Referenced declarations: [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft).

## Symbol `cloneJson`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L43).

```ts
export declare function cloneJson<T>(value: T): T;
```

## Symbol `duplicateAdmission`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L204).

```ts
export declare function duplicateAdmission(submission: SubmissionRecord, saved: {
	entry?: EntryRecord;
}, retryType?: SubmissionDraft["type"]): AdmitResult;
```

Referenced declarations: [`AdmitResult`](conversation-store.md#symbol-admitresult), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `entryBindings`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L71).

```ts
export declare function entryBindings(entry: EntryRecord): (string | number | null)[];
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `isStaleWrite`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L89).

```ts
export declare function isStaleWrite(write: Extract<SubmissionDraft, {
	readonly type: "write";
}>, currentHead: Pick<EntryRecord, "id" | "head"> | undefined, at?: "admission" | "placement"): boolean;
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft).

## Symbol `materializeEntry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L48).

```ts
export declare function materializeEntry(conversationId: ConversationId, id: EntryId, seq: number, draft: EntryDraft, now: number): EntryRecord;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `nextChainedRunId`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L85).

```ts
export declare function nextChainedRunId(conversationId: ConversationId, submissionId: SubmissionId): string;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid).

## Symbol `recordPageSize`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L2).

```ts
export declare function recordPageSize(limit: number): number;
```

## Symbol `selectQueuedInputs`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L112).

```ts
export declare function selectQueuedInputs(submissions: readonly SubmissionRecord[], options: {
	readonly at: "postTools" | "final";
	readonly steeringMode: QueueMode;
	readonly followUpMode: QueueMode;
}): (SubmissionRecord & {
	readonly draft: Extract<SubmissionDraft, {
		type: "input";
	}>;
})[];
```

Referenced declarations: [`QueueMode`](../conversations/conversation-records.md#symbol-queuemode), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `submissionFields`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L221).

```ts
export declare function submissionFields(id: SubmissionId, conversationId: ConversationId, draft: SubmissionDraft, now: number): {
	id: SubmissionId;
	conversationId: ConversationId;
	type: "continue" | "input" | "write";
	requestId?: string;
	delivery?: import("../conversations/conversation-records.ts").SubmissionDelivery;
	draft: SubmissionDraft;
	createdAt: number;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubmissionDelivery`](../conversations/conversation-records.md#symbol-submissiondelivery), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid).

## Symbol `submissionStateStore`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L35).

```ts
export declare function submissionStateStore(store: ConversationStore): SubmissionStateStore;
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`SubmissionStateStore`](conversation-store.md#symbol-submissionstatestore).

## Symbol `validateSubmissionNotify`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L162).

```ts
export declare function validateSubmissionNotify(draft: SubmissionDraft): void;
```

Referenced declarations: [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft).
