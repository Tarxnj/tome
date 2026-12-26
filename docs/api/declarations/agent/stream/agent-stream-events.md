# packages/agent/src/stream/agent-stream-events.ts

[API index](../../../README.md)

Source: [`packages/agent/src/stream/agent-stream-events.ts`](../../../../../packages/agent/src/stream/agent-stream-events.ts).

## Symbol `AgentStreamEvent`

Kind: type.

[Source declaration](../../../../../packages/agent/src/stream/agent-stream-events.ts#L10).

<details>
<summary>Declaration</summary>

```ts
export type AgentStreamEvent = {
	readonly type: "state_changed";
	readonly conversationId: ConversationId;
	readonly namespace: string;
} | {
	readonly type: "run_start";
	readonly conversationId: ConversationId;
	readonly runId: string;
} | {
	readonly type: "run_end";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly summary: RunSummary;
} | {
	readonly type: "turn_start";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly turn: number;
} | {
	readonly type: "assistant_event";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly seq: number;
	readonly event: AssistantMessageEvent;
} | {
	readonly type: "entry_appended";
	/** For an assistant reply, the run that committed it. General entries have no owner. */
	readonly runId?: string;
	readonly conversationId: ConversationId;
	readonly entries: readonly EntryRecord[];
} | {
	readonly type: "tool_start";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly callId: string;
	readonly name: string;
	readonly parentCallId?: string;
	readonly parentRunId?: string;
	readonly conversationRunId?: string;
} | {
	readonly type: "tool_progress";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly callId: string;
	readonly parentRunId?: string;
	readonly conversationRunId?: string;
	readonly parentCallId?: string;
	readonly output: string;
	readonly droppedBytes: number;
	readonly droppedLines: number;
	readonly details?: JsonValue;
	readonly diagnostics?: readonly ToolDiagnostic[];
} | {
	readonly type: "tool_parked";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly callId: string;
	readonly parentRunId?: string;
	readonly conversationRunId?: string;
	readonly parentCallId?: string;
	readonly kind: "sleep" | "wait";
} | {
	readonly type: "tool_end";
	readonly conversationId: ConversationId;
	/** The assistant entry that requested this top-level call. Provider call IDs may repeat. */
	readonly assistantEntryId?: EntryId;
	readonly diagnostics?: readonly ToolDiagnostic[];
	readonly runId: string;
	readonly callId: string;
	readonly parentRunId?: string;
	readonly conversationRunId?: string;
	readonly parentCallId?: string;
	readonly name: string;
	readonly isError: boolean;
} | {
	readonly type: "retry_scheduled";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly attempt: number;
	readonly retryAt: number;
	readonly error: string;
} | {
	readonly type: "compaction_start";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly reason: CompactionReason;
	readonly blocking: boolean;
} | {
	readonly type: "compaction_retry";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly reason: CompactionReason;
	readonly retryAt: number;
} | {
	readonly type: "compaction_end";
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly reason: CompactionReason;
	readonly entryId?: EntryId;
	readonly error?: string;
} | {
	readonly type: "submission_settled";
	readonly conversationId: ConversationId;
	readonly submission: SettledSubmissionRecord;
};
```

</details>

Referenced declarations: [`AssistantMessageEvent`](../../ai/message-types.md#symbol-assistantmessageevent), [`CompactionReason`](../agents/agent-options.md#symbol-compactionreason), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`EntryRecord`](../conversations/conversation-records.md#symbol-entryrecord), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`RunSummary`](../extensions/hooks.md#symbol-runsummary), [`SettledSubmissionRecord`](../conversations/conversation-records.md#symbol-settledsubmissionrecord), [`ToolDiagnostic`](../tools/tool-execution.md#symbol-tooldiagnostic).
