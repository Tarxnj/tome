# packages/agent/src/execution/workflow-steps.ts

[API index](../../../README.md)

Source: [`packages/agent/src/execution/workflow-steps.ts`](../../../../../packages/agent/src/execution/workflow-steps.ts).

## Symbol `AGENT_LOOP_ID`

Kind: value.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L8).

```ts
declare const AGENT_LOOP_ID = "tome.agentLoop";
```

## Symbol `AfterToolsResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L156).

```ts
export type AfterToolsResult = {
	readonly terminate: boolean;
	readonly handoffApplied: boolean;
	readonly ownedSubagentRunIds?: readonly string[];
};
```

## Symbol `AgentActivityMap`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L204).

<details>
<summary>Declaration</summary>

```ts
export type AgentActivityMap = {
	"turn.prepare": (input: {
		readonly conversationId: number;
		readonly turn: number;
		readonly turnCount?: number;
		readonly alreadyCompacted: boolean;
	}, ctx: ActivityContext) => Promise<PrepareTurnResult>;
	"turn.callModel": (input: {
		readonly conversationId: number;
		readonly cutoffEntryId: number;
		readonly modelProvider: string;
		readonly modelId: string;
		readonly attempt: number;
	}, ctx: ActivityContext) => Promise<CallModelResult>;
	"turn.pollDeferred": (input: {
		readonly conversationId: number;
		readonly cutoffEntryId: number;
		readonly modelProvider: string;
		readonly modelId: string;
		readonly handle: EngineJsonValue;
		readonly attempt: number;
		readonly offeredNames?: readonly string[];
	}, ctx: ActivityContext) => Promise<CallModelResult>;
	"turn.cancelDeferred": (input: {
		readonly conversationId: number;
		readonly modelProvider: string;
		readonly modelId: string;
		readonly handle: EngineJsonValue;
	}, ctx: ActivityContext) => Promise<null>;
	"tool.gate": (input: {
		readonly conversationId: number;
		readonly assistantEntryId: number;
		readonly callId: string;
		readonly unoffered?: boolean;
		readonly wake?: ToolWakePayload;
		readonly recheckKey?: string;
	}, ctx: ActivityContext) => Promise<GateToolResult>;
	"tool.exec": (input: {
		readonly conversationId: number;
		readonly assistantEntryId: number;
		readonly callId: string;
		readonly args: EngineJsonValue;
		readonly unoffered?: boolean;
		readonly checkpoint?: EngineJsonValue;
		readonly wake?: ToolWakePayload;
	}, ctx: ActivityContext) => Promise<ExecToolResult>;
	"tool.cancel": (input: {
		readonly conversationId: number;
		readonly assistantEntryId: number;
		readonly callId: string;
		readonly args: EngineJsonValue;
		readonly checkpoint?: EngineJsonValue;
	}, ctx: ActivityContext) => Promise<null>;
	"tool.afterTools": (input: {
		readonly conversationId: number;
		readonly assistantEntryId: number;
		readonly toolResultEntryIds: readonly number[];
		readonly controls: readonly {
			readonly addTools?: readonly string[];
			readonly terminate?: boolean;
			readonly handoff?: string;
		}[];
	}, ctx: ActivityContext) => Promise<AfterToolsResult>;
	"turn.onYield": (input: {
		readonly conversationId: number;
		readonly assistantEntryId: number;
		readonly deferContinuation?: true;
	}, ctx: ActivityContext) => Promise<OnYieldResult>;
	"turn.drainBoundary": (input: {
		readonly conversationId: number;
		readonly at: "postTools" | "final";
		readonly steeringMode: "all" | "one-at-a-time";
		readonly followUpMode: "all" | "one-at-a-time";
	}, ctx: ActivityContext) => Promise<DrainBoundaryStepResult>;
	"turn.settleRun": (input: {
		readonly conversationId: number;
		readonly status: "done" | "unanswered";
		readonly answerEntryId?: number;
		readonly reason?: "aborted" | "failed" | "reset" | "stale" | "turn_limit" | "no_model" | "nothing_to_answer" | "interrupted";
		readonly error?: string;
		readonly afterFailedRun: "keep" | "drain" | "withdraw";
		readonly turns: number;
		readonly assistantEntryId?: number;
		readonly completedCallIds?: readonly string[];
		readonly continuation?: UserInput;
	}, ctx: ActivityContext) => Promise<SettleRunStepResult>;
	"turn.abortCleanup": (input: {
		readonly conversationId: number;
		readonly assistantEntryId?: number;
		readonly completedCallIds: readonly string[];
		readonly turns: number;
	}, ctx: ActivityContext) => Promise<void>;
	"signal.checkBuffered": (input: {
		readonly runId: string;
		readonly subscriptions: readonly SignalSubscription[];
	}, ctx: ActivityContext) => Promise<{
		readonly kind: "signal";
		readonly signal: string;
		readonly key: string;
		readonly value: EngineJsonValue;
	} | null>;
	"compaction.select": (input: ContextCompactionInput, ctx: ActivityContext) => Promise<SelectCompactionResult>;
	"compaction.summarize": (input: {
		readonly conversationId: number;
		readonly reason: "manual" | "threshold" | "overflow";
		readonly tailEntryId: number;
		readonly firstKeptEntryId: number;
		readonly modelProvider: string;
		readonly modelId: string;
		readonly instructions?: string;
		readonly attempt: number;
	}, ctx: ActivityContext) => Promise<SummarizeCompactionResult>;
	"compaction.commit": (input: {
		readonly conversationId: number;
		readonly reason: "manual" | "threshold" | "overflow";
		readonly blocking: boolean;
		readonly firstKeptEntryId: number;
		readonly expectedHead: number | null;
		readonly summary: string;
	}, ctx: ActivityContext) => Promise<CommitCompactionResult>;
	"compaction.fail": (input: {
		readonly conversationId: number;
		readonly reason: "manual" | "threshold" | "overflow";
		readonly error: string;
	}, ctx: ActivityContext) => Promise<void>;
	"tool.cancelRuns": (input: {
		readonly runIds: readonly string[];
		readonly reason: string;
	}, ctx: ActivityContext) => Promise<null>;
	"tool.joinWake": (input: ToolWakePayload, ctx: ActivityContext) => Promise<ToolWakePayload>;
	"tool.nestedGate": (input: NestedToolGateInput, ctx: ActivityContext) => Promise<NestedToolGateResult>;
	"tool.nestedExec": (input: NestedToolStepInput, ctx: ActivityContext) => Promise<NestedToolStepResult>;
	"tool.nestedCancel": (input: NestedToolStepInput, ctx: ActivityContext) => Promise<null>;
	"turn.afterRun": (input: Parameters<AgentActivityMap["turn.settleRun"]>[0], ctx: ActivityContext) => Promise<void>;
	"turn.finishRun": (input: Parameters<AgentActivityMap["turn.settleRun"]>[0], ctx: ActivityContext) => Promise<SettleRunStepResult>;
};
```

</details>

Referenced declarations: [`ActivityContext`](../../core/engine/durable-engine.md#symbol-activitycontext), [`AfterToolsResult`](workflow-steps.md#symbol-aftertoolsresult), [`CallModelResult`](workflow-steps.md#symbol-callmodelresult), [`CommitCompactionResult`](workflow-steps.md#symbol-commitcompactionresult), [`ContextCompactionInput`](workflow-steps.md#symbol-contextcompactioninput), [`DrainBoundaryStepResult`](workflow-steps.md#symbol-drainboundarystepresult), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`ExecToolResult`](workflow-steps.md#symbol-exectoolresult), [`GateToolResult`](workflow-steps.md#symbol-gatetoolresult), [`NestedToolGateInput`](workflow-steps.md#symbol-nestedtoolgateinput), [`NestedToolGateResult`](workflow-steps.md#symbol-nestedtoolgateresult), [`NestedToolStepInput`](workflow-steps.md#symbol-nestedtoolstepinput), [`NestedToolStepResult`](workflow-steps.md#symbol-nestedtoolstepresult), [`OnYieldResult`](workflow-steps.md#symbol-onyieldresult), [`PrepareTurnResult`](workflow-steps.md#symbol-prepareturnresult), [`SelectCompactionResult`](workflow-steps.md#symbol-selectcompactionresult), [`SettleRunStepResult`](workflow-steps.md#symbol-settlerunstepresult), [`SignalSubscription`](../../core/engine/durable-engine.md#symbol-signalsubscription), [`SummarizeCompactionResult`](workflow-steps.md#symbol-summarizecompactionresult), [`ToolWakePayload`](workflow-steps.md#symbol-toolwakepayload), [`UserInput`](../conversations/conversation-records.md#symbol-userinput).

## Symbol `AgentLoopInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L16).

```ts
export type AgentLoopInput = {
	readonly conversationId: number;
	/** Omitted by earlier persisted runs. */
	readonly answerBoundaryVersion?: 2;
};
```

## Symbol `AgentLoopOutput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L22).

```ts
export type AgentLoopOutput = {
	readonly status: "done" | "unanswered";
	readonly answerEntryId?: number;
	readonly reason?: string;
	readonly error?: string;
	readonly turns: number;
};
```

## Symbol `CONTEXT_COMPACTION_ID`

Kind: value.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L9).

```ts
declare const CONTEXT_COMPACTION_ID = "tome.contextCompaction";
```

## Symbol `CallModelResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L76).

```ts
export type CallModelResult = {
	readonly kind: "ok";
	readonly assistantEntryId: number;
	readonly toolCalls: readonly PlannedToolCall[];
} | {
	readonly kind: "deferred";
	readonly handle: EngineJsonValue;
	readonly pollAfterMs: number;
	readonly modelProvider: string;
	readonly modelId: string;
	readonly offeredNames?: readonly string[];
} | {
	readonly kind: "overflow";
	readonly assistantEntryId?: number;
	readonly error: string;
} | {
	readonly kind: "retryable_error";
	readonly assistantEntryId?: number;
	readonly error: string;
	readonly retryAt: number;
} | {
	readonly kind: "error";
	readonly assistantEntryId?: number;
	readonly error: string;
};
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`PlannedToolCall`](workflow-steps.md#symbol-plannedtoolcall).

## Symbol `CommitCompactionResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L198).

```ts
export type CommitCompactionResult = {
	readonly entryId?: number;
	readonly submissionId?: number;
};
```

## Symbol `ContextCompactionInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L30).

```ts
export type ContextCompactionInput = {
	readonly conversationId: number;
	readonly reason: "manual" | "threshold" | "overflow";
	readonly blocking: boolean;
	readonly instructions?: string;
};
```

## Symbol `ContextCompactionOutput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L38).

```ts
export type ContextCompactionOutput = {
	readonly status: "compacted" | "queued" | "skipped" | "failed";
	readonly entryId?: number;
	readonly submissionId?: number;
	readonly error?: string;
};
```

## Symbol `DrainBoundaryStepResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L168).

```ts
export type DrainBoundaryStepResult = {
	readonly placedCount: number;
	readonly reset: boolean;
};
```

## Symbol `ExecToolResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L130).

```ts
export type ExecToolResult = {
	readonly kind: "done";
	readonly entryId: number;
	readonly isError: boolean;
	readonly control?: {
		readonly addTools?: readonly string[];
		readonly terminate?: boolean;
		readonly handoff?: string;
	};
} | {
	readonly kind: "park_sleep";
	readonly until?: number;
	readonly signals?: readonly SignalSubscription[];
	readonly checkpoint?: EngineJsonValue;
} | {
	readonly kind: "park_wait";
	readonly until?: number;
	readonly runIds: readonly string[];
	readonly policy: "allSettled" | "any" | "failFast";
	readonly cancelRemaining?: boolean;
	readonly checkpoint?: EngineJsonValue;
};
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`SignalSubscription`](../../core/engine/durable-engine.md#symbol-signalsubscription).

## Symbol `GateToolResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L107).

```ts
export type GateToolResult = {
	readonly kind: "allow";
	readonly args: EngineJsonValue;
} | {
	readonly kind: "blocked";
	readonly entryId: number;
} | {
	readonly kind: "sleep";
	readonly recheckKey?: string;
	readonly until?: number;
	readonly signals?: readonly SignalSubscription[];
};
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`SignalSubscription`](../../core/engine/durable-engine.md#symbol-signalsubscription).

## Symbol `NestedToolGate`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L406).

```ts
export type NestedToolGate = {
	readonly index: number;
	readonly sleep: GateSleep;
	readonly arguments?: JsonObject;
	readonly registryToken?: string;
};
```

Referenced declarations: [`GateSleep`](../tools/tool-execution.md#symbol-gatesleep), [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject).

## Symbol `NestedToolGateInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L452).

```ts
type NestedToolGateInput = NestedToolInput & {
	readonly gate: NestedToolGate;
	readonly wake?: ToolWake;
	readonly recheckKey?: string;
	readonly recheck?: true;
};
```

Referenced declarations: [`NestedToolGate`](workflow-steps.md#symbol-nestedtoolgate), [`NestedToolInput`](workflow-steps.md#symbol-nestedtoolinput), [`ToolWake`](../tools/tool-execution.md#symbol-toolwake).

## Symbol `NestedToolGateResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L413).

```ts
export type NestedToolGateResult = {
	readonly kind: "allow";
	readonly args: JsonObject;
} | {
	readonly kind: "sleep";
	readonly args: JsonObject;
	readonly gate: NestedToolGate;
	readonly recheckKey?: string;
} | {
	readonly kind: "blocked";
	readonly result: ToolExecutionResult;
};
```

Referenced declarations: [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`NestedToolGate`](workflow-steps.md#symbol-nestedtoolgate), [`ToolExecutionResult`](../tools/tool-execution.md#symbol-toolexecutionresult).

## Symbol `NestedToolInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L418).

```ts
export type NestedToolInput = {
	readonly gate?: NestedToolGate;
	readonly conversationId: number;
	readonly memoRunId: string;
	readonly memoStepKey: string;
	readonly legacyStepKeys: readonly string[];
	readonly call: {
		readonly type: "toolCall";
		readonly id: string;
		readonly name: string;
		readonly arguments: JsonObject;
		readonly parent?: {
			readonly runId: string;
			readonly callId: string;
		};
	};
	readonly emitProgress: boolean;
	readonly progressCallId: string;
};
```

Referenced declarations: [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`NestedToolGate`](workflow-steps.md#symbol-nestedtoolgate).

## Symbol `NestedToolOutput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L435).

```ts
export type NestedToolOutput = {
	readonly result: ToolExecutionResult;
	readonly retained: BoundedOutput;
	readonly diagnostics: readonly ToolDiagnostic[];
	readonly details?: JsonValue;
	readonly durationMs: number;
};
```

Referenced declarations: [`BoundedOutput`](../../core/output.md#symbol-boundedoutput), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolDiagnostic`](../tools/tool-execution.md#symbol-tooldiagnostic), [`ToolExecutionResult`](../tools/tool-execution.md#symbol-toolexecutionresult).

## Symbol `NestedToolStepInput`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L443).

```ts
type NestedToolStepInput = NestedToolInput & {
	readonly gateOnly?: true;
	readonly checkpoint?: JsonValue;
	readonly wake?: ToolWake;
};
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`NestedToolInput`](workflow-steps.md#symbol-nestedtoolinput), [`ToolWake`](../tools/tool-execution.md#symbol-toolwake).

## Symbol `NestedToolStepResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L449).

```ts
export type NestedToolStepResult = {
	readonly kind: "done";
	readonly value: NestedToolOutput;
} | {
	readonly kind: "park";
	readonly park: ToolPark;
};
```

Referenced declarations: [`NestedToolOutput`](workflow-steps.md#symbol-nestedtooloutput), [`ToolPark`](../tools/tool-execution.md#symbol-toolpark).

## Symbol `OnYieldResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L162).

```ts
export type OnYieldResult = {
	readonly continueTurn: boolean;
	readonly continuation?: UserInput;
	readonly ownedSubagentRunIds?: readonly string[];
};
```

Referenced declarations: [`UserInput`](../conversations/conversation-records.md#symbol-userinput).

## Symbol `PlannedToolCall`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L68).

```ts
export type PlannedToolCall = {
	readonly callId: string;
	readonly name: string;
	readonly executionMode: "parallel" | "sequential";
	readonly replay: "safe" | "unsafe";
	readonly unoffered?: boolean;
};
```

## Symbol `PrepareTurnResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L45).

```ts
export type PrepareTurnResult = {
	readonly kind: "ready";
	readonly cutoffEntryId: number;
	readonly modelProvider: string;
	readonly modelId: string;
	readonly maxTurns?: number;
	readonly toolExecution: "parallel" | "sequential";
	readonly steeringMode: "all" | "one-at-a-time";
	readonly followUpMode: "all" | "one-at-a-time";
	readonly afterFailedRun: "keep" | "drain" | "withdraw";
	readonly retry: RetrySnapshot;
	readonly compaction: "none" | "blocking" | "background";
	readonly overflowCompactionEnabled: boolean;
} | {
	readonly kind: "stop";
	readonly superseded?: true;
	readonly reason: "no_model" | "nothing_to_answer" | "turn_limit";
	readonly error: string;
	readonly afterFailedRun: "keep" | "drain" | "withdraw";
};
```

Referenced declarations: [`RetrySnapshot`](workflow-steps.md#symbol-retrysnapshot).

## Symbol `RetrySnapshot`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L14).

```ts
export type RetrySnapshot = ConversationRetryPolicy;
```

Referenced declarations: [`ConversationRetryPolicy`](../agents/agent-options.md#symbol-conversationretrypolicy).

## Symbol `SelectCompactionResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L179).

```ts
export type SelectCompactionResult = {
	readonly kind: "skip";
} | {
	readonly kind: "error";
	readonly error: string;
} | {
	readonly kind: "done";
	readonly entryId?: number;
	readonly submissionId?: number;
} | {
	readonly kind: "summarize";
	readonly tailEntryId: number;
	readonly firstKeptEntryId: number;
	readonly expectedHead: number | null;
	readonly modelProvider: string;
	readonly modelId: string;
	readonly retry: RetrySnapshot;
};
```

Referenced declarations: [`RetrySnapshot`](workflow-steps.md#symbol-retrysnapshot).

## Symbol `SettleRunStepResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L173).

```ts
export type SettleRunStepResult = {
	readonly nextRunId?: string;
	readonly afterRun?: true;
	readonly continued?: true;
};
```

## Symbol `SummarizeCompactionResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L193).

```ts
export type SummarizeCompactionResult = {
	readonly kind: "ok";
	readonly summary: string;
} | {
	readonly kind: "retryable_error";
	readonly error: string;
	readonly retryAt: number;
} | {
	readonly kind: "error";
	readonly error: string;
};
```

## Symbol `ToolWakePayload`

Kind: type.

[Source declaration](../../../../../packages/agent/src/execution/workflow-steps.ts#L117).

```ts
export type ToolWakePayload = {
	readonly kind: "signal";
	readonly signal: string;
	readonly key: string;
	readonly value: EngineJsonValue;
} | {
	readonly kind: "timeout";
} | {
	readonly kind: "children";
	readonly outcomes: readonly {
		readonly runId: string;
		readonly status: string;
		readonly value?: EngineJsonValue;
		readonly error?: string;
	}[];
};
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue).
