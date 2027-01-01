# packages/agent/src/store/submission-admission.ts

[API index](../../../README.md)

Source: [`packages/agent/src/store/submission-admission.ts`](../../../../../packages/agent/src/store/submission-admission.ts).

## Symbol `Admission`

Kind: type.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L372).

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
	editsAfter?(tail: EntryId): Promise<readonly ContextEdit[]>;
	append(entry: EntryDraft): Promise<EntryRecord>;
	insert(record: SubmissionRecord): Promise<void>;
	update(record: SubmissionRecord): Promise<void>;
	activate(run: ActiveRunRecord): Promise<void>;
};
```

Referenced declarations: [`ActiveRunRecord`](../conversations/conversation-records.md#symbol-activerunrecord), [`ContextEdit`](../conversations/conversation-records.md#symbol-contextedit), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `addUsage`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L245).

```ts
export declare function addUsage(base: Usage | undefined, delta: Usage): Usage;
```

Referenced declarations: [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `admitNewSubmission`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L403).

```ts
export declare function admitNewSubmission(tx: Admission): Promise<AdmitResult>;
```

Referenced declarations: [`Admission`](submission-admission.md#symbol-admission), [`AdmitResult`](conversation-store.md#symbol-admitresult).

## Symbol `blocksContinuation`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L179).

```ts
export declare function blocksContinuation(submission: SubmissionRecord): boolean;
```

Referenced declarations: [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `buildInputEntry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L312).

```ts
export declare function buildInputEntry(draft: Extract<SubmissionDraft, {
	type: "input";
}>, now: number): EntryDraft;
```

Referenced declarations: [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft).

## Symbol `duplicateAdmission`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L338).

```ts
export declare function duplicateAdmission(submission: SubmissionRecord, saved: {
	entry?: EntryRecord;
}, retryType?: SubmissionDraft["type"]): AdmitResult;
```

Referenced declarations: [`AdmitResult`](conversation-store.md#symbol-admitresult), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord).

## Symbol `entryBindings`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L129).

```ts
export declare function entryBindings(entry: EntryRecord): (string | number | null)[];
```

Referenced declarations: [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `isStaleHead`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L148).

```ts
export declare function isStaleHead(expectedHead: EntryId | null | undefined, currentHead: Pick<EntryRecord, "id" | "head"> | undefined, firstKept: EntryDraft["head"], edits?: readonly ContextEdit[]): boolean;
```

Referenced declarations: [`ContextEdit`](../conversations/conversation-records.md#symbol-contextedit), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `isStaleWrite`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L164).

```ts
export declare function isStaleWrite(write: WriteSubmissionDraft, currentHead: Pick<EntryRecord, "id" | "head"> | undefined, at?: "admission" | "placement", edits?: readonly ContextEdit[]): boolean;
```

Referenced declarations: [`ContextEdit`](../conversations/conversation-records.md#symbol-contextedit), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`WriteSubmissionDraft`](../conversations/conversation-records.md#symbol-writesubmissiondraft).

## Symbol `isStaleWriteTx`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L390).

```ts
export declare function isStaleWriteTx(tx: Pick<Admission, "head" | "editsAfter">, write: WriteSubmissionDraft, at?: "admission" | "placement"): Promise<boolean>;
```

Referenced declarations: [`Admission`](submission-admission.md#symbol-admission), [`WriteSubmissionDraft`](../conversations/conversation-records.md#symbol-writesubmissiondraft).

## Symbol `materializeEntry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L107).

```ts
export declare function materializeEntry(conversationId: ConversationId, id: EntryId, seq: number, draft: EntryDraft, now: number): EntryRecord;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord).

## Symbol `nextChainedRunId`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L143).

```ts
export declare function nextChainedRunId(conversationId: ConversationId, submissionId: SubmissionId): string;
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid).

## Symbol `planQueuedInputs`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L206).

```ts
export declare function planQueuedInputs(queued: readonly SubmissionRecord[], { settlement, afterFailedRun, steeringMode, followUpMode }: SettleRunOptions): {
	readonly inputs: ReturnType<typeof selectQueuedInputs>;
	readonly withdrawn: SettledSubmissionRecord[];
	readonly stopBefore: SubmissionId | undefined;
};
```

Referenced declarations: [`SettleRunOptions`](conversation-store.md#symbol-settlerunoptions), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid), [`SubmissionRecord`](../conversations/conversation-records.md#symbol-submissionrecord), [`selectQueuedInputs`](submission-admission.md#symbol-selectqueuedinputs).

## Symbol `recordTimestamp`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L101).

```ts
export declare function recordTimestamp(value: number): number;
```

## Symbol `selectQueuedInputs`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L188).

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

## Symbol `snapshotAppend`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L89).

```ts
export declare function snapshotAppend(drafts: readonly EntryDraft[], options?: AppendEntriesOptions): {
	drafts: EntryDraft[];
	options: AppendEntriesOptions | undefined;
};
```

Referenced declarations: [`AppendEntriesOptions`](conversation-store.md#symbol-appendentriesoptions), [`EntryDraft`](../conversations/conversation-records.md#symbol-entrydraft).

## Symbol `submissionFields`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L355).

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

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L72).

```ts
export declare function submissionStateStore(store: ConversationStore): SubmissionStateStore;
```

Referenced declarations: [`ConversationStore`](conversation-store.md#symbol-conversationstore), [`SubmissionStateStore`](conversation-store.md#symbol-submissionstatestore).

## Symbol `validateSubmissionDraft`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L287).

```ts
export declare function validateSubmissionDraft(draft: SubmissionDraft, now?: number): void;
```

Referenced declarations: [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft).

## Symbol `validateSubmissionNotify`

Kind: function.

[Source declaration](../../../../../packages/agent/src/store/submission-admission.ts#L299).

```ts
export declare function validateSubmissionNotify(draft: SubmissionDraft): void;
```

Referenced declarations: [`SubmissionDraft`](../conversations/conversation-records.md#symbol-submissiondraft).
