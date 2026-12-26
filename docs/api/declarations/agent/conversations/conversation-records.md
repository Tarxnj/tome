# packages/agent/src/conversations/conversation-records.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/conversation-records.ts`](../../../../../packages/agent/src/conversations/conversation-records.ts).

## Symbol `ActiveRunRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L70).

```ts
export type ActiveRunRecord = {
	readonly runId: string;
	readonly pendingDispatch?: true | {
		readonly parentRunId: string;
	};
	readonly startedAt: number;
	readonly turn: number;
	readonly submissions: readonly SubmissionId[];
	readonly firstEntryId?: EntryId;
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid), [`SubmissionId`](record-ids.md#symbol-submissionid).

## Symbol `AfterFailedRun`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L243).

```ts
export type AfterFailedRun = "keep" | "drain" | "withdraw";
```

## Symbol `ContextEdit`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L14).

```ts
export type ContextEdit = {
	readonly target: EntryId;
	readonly action: "omit";
} | {
	readonly target: EntryId;
	readonly action: "replace";
	readonly messages: readonly Message[];
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid), [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `ContextView`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L178).

```ts
export type ContextView = {
	readonly head: (EntryRecord & {
		readonly head: EntryId;
	}) | undefined;
	readonly entries: readonly EntryRecord[];
	readonly contributions: readonly (readonly Message[])[];
	readonly messages: readonly Message[];
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid), [`EntryRecord`](conversation-records.md#symbol-entryrecord), [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `ContinueSubmissionDraft`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L130).

```ts
export type ContinueSubmissionDraft = {
	readonly type: "continue";
	readonly requestId?: string;
	readonly notify?: SubmissionNotify;
};
```

Referenced declarations: [`SubmissionNotify`](conversation-records.md#symbol-submissionnotify).

## Symbol `ConversationRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L59).

```ts
export type ConversationRecord = {
	/** Workflow that owns this conversation, independent of its fork parent. */
	readonly ownerRunId?: string;
	readonly id: ConversationId;
	readonly parentId?: ConversationId;
	readonly forkAtEntryId?: EntryId;
	readonly createdAt: number;
	readonly metadata?: JsonObject;
};
```

Referenced declarations: [`ConversationId`](record-ids.md#symbol-conversationid), [`EntryId`](record-ids.md#symbol-entryid), [`JsonObject`](../../spine/json.md#symbol-jsonobject).

## Symbol `Cursor`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L231).

```ts
export type Cursor = string;
```

## Symbol `Entry`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L45).

```ts
export interface Entry<Data extends JsonValue = never> {
	readonly kind: string;
	is(entry: EntryRecord | undefined): entry is EntryRecord<Data>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `kind` | [Source](../../../../../packages/agent/src/conversations/conversation-records.ts#L46) |
| `is` | [Source](../../../../../packages/agent/src/conversations/conversation-records.ts#L47) |

Referenced declarations: [`EntryRecord`](conversation-records.md#symbol-entryrecord), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `EntryBody`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L42).

```ts
export type EntryBody<Data extends JsonValue = JsonValue> = Omit<EntryDraft<Data>, "kind">;
```

Referenced declarations: [`EntryDraft`](conversation-records.md#symbol-entrydraft), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `EntryDraft`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L32).

```ts
export type EntryDraft<Data extends JsonValue = JsonValue> = {
	readonly kind: string;
	readonly timestamp?: number;
	readonly data?: Data;
	readonly model?: readonly Message[];
	readonly head?: EntryId | "self";
	readonly edits?: readonly ContextEdit[];
};
```

Referenced declarations: [`ContextEdit`](conversation-records.md#symbol-contextedit), [`EntryId`](record-ids.md#symbol-entryid), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `EntryQuery`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L51).

```ts
export type EntryQuery = {
	readonly conversationId: ConversationId;
	readonly minEntryId?: EntryId;
	readonly maxEntryId?: EntryId;
	readonly order?: "ascending" | "descending";
};
```

Referenced declarations: [`ConversationId`](record-ids.md#symbol-conversationid), [`EntryId`](record-ids.md#symbol-entryid).

## Symbol `EntryRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L19).

```ts
export type EntryRecord<Data extends JsonValue = JsonValue> = {
	readonly id: EntryId;
	readonly conversationId: ConversationId;
	readonly seq: number;
	readonly kind: string;
	readonly timestamp: number;
	readonly data?: Data;
	readonly model?: readonly Message[];
	readonly head?: EntryId;
	readonly edits?: readonly ContextEdit[];
};
```

Referenced declarations: [`ContextEdit`](conversation-records.md#symbol-contextedit), [`ConversationId`](record-ids.md#symbol-conversationid), [`EntryId`](record-ids.md#symbol-entryid), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`Message`](../../ai/message-types.md#symbol-message).

## Symbol `ForkStatePolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L246).

```ts
export type ForkStatePolicy = "asOf" | "current" | "initial";
```

## Symbol `InputSubmissionDraft`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L106).

```ts
export type InputSubmissionDraft = {
	readonly type: "input";
	readonly whenBusy?: SubmissionDelivery;
	readonly whenIdle?: "reject";
	readonly onAbort?: "withdraw" | "keep";
	readonly requestId?: string;
	readonly notify?: SubmissionNotify;
} & ({
	readonly content: UserInput;
	readonly entry?: EntryDraft;
} | {
	readonly entry: EntryDraft;
	readonly content?: UserInput;
});
```

Referenced declarations: [`EntryDraft`](conversation-records.md#symbol-entrydraft), [`SubmissionDelivery`](conversation-records.md#symbol-submissiondelivery), [`SubmissionNotify`](conversation-records.md#symbol-submissionnotify), [`UserInput`](conversation-records.md#symbol-userinput).

## Symbol `ModelProgressPayload`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L192).

```ts
export type ModelProgressPayload = {
	readonly kind: "model";
	readonly stepKey: string;
	readonly attempt: number;
	readonly message: AssistantMessage;
};
```

Referenced declarations: [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage).

## Symbol `Page`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L234).

```ts
export type Page<T, C = Cursor> = {
	readonly items: readonly T[];
	readonly next?: C;
};
```

Referenced declarations: [`Cursor`](conversation-records.md#symbol-cursor).

## Symbol `QueueMode`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L240).

```ts
export type QueueMode = "all" | "one-at-a-time";
```

## Symbol `SUBMISSION_SETTLED_SIGNAL`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L83).

```ts
declare const SUBMISSION_SETTLED_SIGNAL = "tome.submissionSettled";
```

## Symbol `SettledSubmissionRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L172).

```ts
export type SettledSubmissionRecord = SubmissionRecord & {
	readonly status: "done" | "unanswered";
	readonly settlement: SubmissionSettlement;
};
```

Referenced declarations: [`SubmissionRecord`](conversation-records.md#symbol-submissionrecord), [`SubmissionSettlement`](conversation-records.md#symbol-submissionsettlement).

## Symbol `StateDefinition`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L7).

```ts
export type StateDefinition<T = JsonValue> = {
	readonly namespace: string;
	readonly forkPolicy: ForkStatePolicy;
	initial(): T;
};
```

Referenced declarations: [`ForkStatePolicy`](conversation-records.md#symbol-forkstatepolicy), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `StreamProgressPayload`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L219).

```ts
export type StreamProgressPayload = ModelProgressPayload | ToolProgressPayload;
```

Referenced declarations: [`ModelProgressPayload`](conversation-records.md#symbol-modelprogresspayload), [`ToolProgressPayload`](conversation-records.md#symbol-toolprogresspayload).

## Symbol `StreamProgressRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L222).

```ts
export type StreamProgressRecord = {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly key: string;
	readonly payload: StreamProgressPayload;
	readonly updatedAt: number;
};
```

Referenced declarations: [`ConversationId`](record-ids.md#symbol-conversationid), [`StreamProgressPayload`](conversation-records.md#symbol-streamprogresspayload).

## Symbol `SubmissionDelivery`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L80).

```ts
export type SubmissionDelivery = "steer" | "followUp" | "reject";
```

## Symbol `SubmissionDraft`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L137).

```ts
export type SubmissionDraft = InputSubmissionDraft | WriteSubmissionDraft | ContinueSubmissionDraft;
```

Referenced declarations: [`ContinueSubmissionDraft`](conversation-records.md#symbol-continuesubmissiondraft), [`InputSubmissionDraft`](conversation-records.md#symbol-inputsubmissiondraft), [`WriteSubmissionDraft`](conversation-records.md#symbol-writesubmissiondraft).

## Symbol `SubmissionNotify`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L86).

```ts
export type SubmissionNotify = {
	readonly runId: string;
	readonly key: string;
	readonly signal?: string;
};
```

## Symbol `SubmissionRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L157).

```ts
export type SubmissionRecord = {
	readonly id: SubmissionId;
	readonly conversationId: ConversationId;
	readonly type: SubmissionDraft["type"];
	readonly requestId?: string;
	readonly delivery?: SubmissionDelivery;
	readonly draft: SubmissionDraft;
	readonly status: "queued" | "placed" | "done" | "unanswered";
	readonly createdAt: number;
	readonly entryId?: EntryId;
	readonly runId?: string;
	readonly settlement?: SubmissionSettlement;
};
```

Referenced declarations: [`ConversationId`](record-ids.md#symbol-conversationid), [`EntryId`](record-ids.md#symbol-entryid), [`SubmissionDelivery`](conversation-records.md#symbol-submissiondelivery), [`SubmissionDraft`](conversation-records.md#symbol-submissiondraft), [`SubmissionId`](record-ids.md#symbol-submissionid), [`SubmissionSettlement`](conversation-records.md#symbol-submissionsettlement).

## Symbol `SubmissionSettledSignal`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L93).

```ts
export type SubmissionSettledSignal = {
	readonly id: SubmissionId;
	readonly conversationId: ConversationId;
	readonly type: SubmissionDraft["type"];
	readonly status: "done" | "unanswered";
	readonly settlement: SubmissionSettlement;
	readonly createdAt: number;
	readonly requestId?: string;
	readonly entryId?: EntryId;
	readonly runId?: string;
};
```

Referenced declarations: [`ConversationId`](record-ids.md#symbol-conversationid), [`EntryId`](record-ids.md#symbol-entryid), [`SubmissionDraft`](conversation-records.md#symbol-submissiondraft), [`SubmissionId`](record-ids.md#symbol-submissionid), [`SubmissionSettlement`](conversation-records.md#symbol-submissionsettlement).

## Symbol `SubmissionSettlement`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L140).

```ts
export type SubmissionSettlement = {
	readonly status: "done";
	readonly answerEntryId?: EntryId;
	readonly entryId?: EntryId;
} | {
	readonly status: "unanswered";
	readonly reason: "aborted" | "failed" | "reset" | "stale" | "turn_limit" | "no_model" | "nothing_to_answer" | "interrupted";
	readonly error?: string;
};
```

Referenced declarations: [`EntryId`](record-ids.md#symbol-entryid).

## Symbol `ToolProgressPayload`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L200).

```ts
export type ToolProgressPayload = {
	readonly kind: "tool";
	readonly stepKey: string;
	readonly callId: string;
	readonly parentCallId?: string;
	readonly parentRunId?: string;
	/** The conversation's active run when the immediate parent is itself a nested tool. */
	readonly conversationRunId?: string;
	/** False keeps the draft for interruption recovery only. */
	readonly emitProgress?: boolean;
	readonly toolName: string;
	readonly output: string;
	readonly droppedBytes: number;
	readonly droppedLines: number;
	readonly details?: JsonValue;
	readonly diagnostics?: readonly ToolDiagnostic[];
};
```

Referenced declarations: [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`ToolDiagnostic`](../tools/tool-execution.md#symbol-tooldiagnostic).

## Symbol `UsageState`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L186).

```ts
export type UsageState = {
	readonly models: Record<string, Usage>;
	readonly tools: Record<string, Usage>;
};
```

Referenced declarations: [`Usage`](../../ai/message-types.md#symbol-usage).

## Symbol `UserInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L237).

```ts
export type UserInput = UserMessage["content"];
```

Referenced declarations: [`UserMessage`](../../ai/message-types.md#symbol-usermessage).

## Symbol `WriteSubmissionDraft`

Kind: type.

[Source declaration](../../../../../packages/agent/src/conversations/conversation-records.ts#L119).

```ts
export type WriteSubmissionDraft = {
	readonly type: "write";
	readonly entry: EntryDraft;
	readonly expectedHead?: EntryId | null;
	/** Selection tail for a summary with a numeric head. Later edits to its prefix make this write stale. */
	readonly summaryTail?: EntryId;
	readonly requestId?: string;
	readonly notify?: SubmissionNotify;
};
```

Referenced declarations: [`EntryDraft`](conversation-records.md#symbol-entrydraft), [`EntryId`](record-ids.md#symbol-entryid), [`SubmissionNotify`](conversation-records.md#symbol-submissionnotify).
