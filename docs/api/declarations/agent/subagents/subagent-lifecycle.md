# packages/agent/src/subagents/subagent-lifecycle.ts

[API index](../../../README.md)

Source: [`packages/agent/src/subagents/subagent-lifecycle.ts`](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts).

## Symbol `DEFAULT_MAX_SUBAGENT_DEPTH`

Kind: value.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L27).

```ts
declare const DEFAULT_MAX_SUBAGENT_DEPTH = 4;
```

## Symbol `SUBAGENT_STATE_NS`

Kind: value.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L25).

```ts
declare const SUBAGENT_STATE_NS = "agent.subagents";
```

## Symbol `SubagentContextState`

Kind: value.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L61).

```ts
declare const SubagentContextState: import("../conversations/conversation-records.ts").StateDefinition<SubagentState>;
```

Referenced declarations: [`StateDefinition`](../conversations/conversation-records.md#symbol-statedefinition), [`SubagentState`](subagent-lifecycle.md#symbol-subagentstate).

## Symbol `SubagentHandle`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L104).

```ts
export interface SubagentHandle<T extends ToolRegistration = ToolRegistration> {
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly runId?: string;
	readonly parentConversationId?: ConversationId;
	readonly role?: string;
	readonly depth: number;
	status(context?: Context): Promise<SubagentStatus>;
	wait(context?: Context): Promise<SubagentResult>;
	cancel(reason?: string, context?: Context): Promise<void>;
	conversation(context?: Context): Promise<Conversation<T> | undefined>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L105) |
| `conversationId` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L106) |
| `runId` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L107) |
| `parentConversationId` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L108) |
| `role` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L109) |
| `depth` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L110) |
| `status` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L111) |
| `wait` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L112) |
| `cancel` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L113) |
| `conversation` | [Source](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L114) |

Referenced declarations: [`Context`](../../spine/context/index.md#symbol-context), [`Conversation`](../runtime/agent-runtime.md#symbol-conversation), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubagentResult`](subagent-lifecycle.md#symbol-subagentresult), [`SubagentStatus`](subagent-lifecycle.md#symbol-subagentstatus), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `SubagentRecord`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L33).

```ts
export type SubagentRecord = {
	readonly admissionPending?: true;
	readonly submissionId?: SubmissionId;
	readonly turns?: number;
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly runId?: string;
	readonly parentConversationId?: ConversationId;
	readonly parentRunId?: string;
	readonly owned?: boolean;
	readonly role?: string;
	readonly depth: number;
	readonly status: SubagentStatus;
	readonly createdAt: number;
	readonly finishedAt?: number;
	readonly answerText?: string;
	readonly error?: string;
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubagentStatus`](subagent-lifecycle.md#symbol-subagentstatus), [`SubmissionId`](../conversations/record-ids.md#symbol-submissionid).

## Symbol `SubagentResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L89).

```ts
export type SubagentResult = {
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly parentConversationId?: ConversationId;
	readonly role?: string;
	readonly depth: number;
	readonly status: Exclude<SubagentStatus, "running">;
	readonly answerText: string;
	readonly answer?: AssistantMessage;
	readonly error?: string;
	readonly turns: number;
	readonly usage: UsageState;
};
```

Referenced declarations: [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubagentStatus`](subagent-lifecycle.md#symbol-subagentstatus), [`UsageState`](../conversations/conversation-records.md#symbol-usagestate).

## Symbol `SubagentSpec`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L68).

```ts
export type SubagentSpec<T extends ToolRegistration = ToolRegistration> = {
	readonly id?: string;
	readonly role?: string;
	readonly agent?: AgentBlueprint<T> | AgentChange;
	readonly input: UserInput;
	/** Include the parent history through this entry. Choose a complete turn boundary. */
	readonly forkAt?: EntryId;
	/** Runs before admission of the first input. Host initialization must be idempotent on a retried spawn. */
	readonly prepareConversation?: (conversation: Conversation<T>, context: Context) => Promise<void>;
	readonly maxDepth?: number;
	/** Whether the parent owns this subagent (abort cascades to it and parent waits until it finishes). Defaults to true when a parent exists. */
	readonly owned?: boolean;
	readonly parentRunId?: string;
	readonly inheritModel?: boolean;
	readonly inheritCwd?: boolean;
	readonly metadata?: JsonObject;
	readonly idempotencyKey?: string;
	readonly context?: Context;
};
```

Referenced declarations: [`AgentBlueprint`](../extensions/agent-definitions.md#symbol-agentblueprint), [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`Context`](../../spine/context/index.md#symbol-context), [`Conversation`](../runtime/agent-runtime.md#symbol-conversation), [`EntryId`](../conversations/record-ids.md#symbol-entryid), [`JsonObject`](../../spine/json.md#symbol-jsonobject), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`UserInput`](../conversations/conversation-records.md#symbol-userinput).

## Symbol `SubagentState`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L53).

```ts
export type SubagentState = {
	readonly parentConversationId?: ConversationId;
	readonly depth: number;
	readonly role?: string;
	readonly children: readonly SubagentRecord[];
};
```

Referenced declarations: [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`SubagentRecord`](subagent-lifecycle.md#symbol-subagentrecord).

## Symbol `SubagentStatus`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L30).

```ts
export type SubagentStatus = "running" | "completed" | "failed" | "cancelled";
```

## Symbol `cancelSubagents`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L787).

```ts
export declare function cancelSubagents<T extends ToolRegistration = ToolRegistration>(runtime: AgentRuntime<T>, parentConversation: Conversation, reason?: string, context?: Context): Promise<number>;
```

Referenced declarations: [`AgentRuntime`](../runtime/agent-runtime.md#symbol-agentruntime), [`Context`](../../spine/context/index.md#symbol-context), [`Conversation`](../runtime/agent-runtime.md#symbol-conversation), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `extractAssistantText`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L132).

```ts
export declare function extractAssistantText(message: AssistantMessage | undefined): string;
```

Referenced declarations: [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage).

## Symbol `listSubagents`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L648).

```ts
export declare function listSubagents<T extends ToolRegistration = ToolRegistration>(runtime: AgentRuntime<T>, parentConversation: Conversation, context?: Context): Promise<readonly SubagentRecord[]>;
```

Referenced declarations: [`AgentRuntime`](../runtime/agent-runtime.md#symbol-agentruntime), [`Context`](../../spine/context/index.md#symbol-context), [`Conversation`](../runtime/agent-runtime.md#symbol-conversation), [`SubagentRecord`](subagent-lifecycle.md#symbol-subagentrecord), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `spawnSubagent`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/subagent-lifecycle.ts#L371).

```ts
export declare function spawnSubagent<T extends ToolRegistration = ToolRegistration>(runtime: AgentRuntime<T>, options: SubagentSpec<T> & {
	readonly parentConversation?: Conversation;
}): Promise<SubagentHandle<T>>;
```

Referenced declarations: [`AgentRuntime`](../runtime/agent-runtime.md#symbol-agentruntime), [`Conversation`](../runtime/agent-runtime.md#symbol-conversation), [`SubagentHandle`](subagent-lifecycle.md#symbol-subagenthandle), [`SubagentSpec`](subagent-lifecycle.md#symbol-subagentspec), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
