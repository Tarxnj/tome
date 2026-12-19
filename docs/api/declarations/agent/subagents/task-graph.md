# packages/agent/src/subagents/task-graph.ts

[API index](../../../README.md)

Source: [`packages/agent/src/subagents/task-graph.ts`](../../../../../packages/agent/src/subagents/task-graph.ts).

## Symbol `DEFAULT_TASK_GRAPH_CONCURRENCY`

Kind: value.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L18).

```ts
declare const DEFAULT_TASK_GRAPH_CONCURRENCY = 4;
```

## Symbol `TASK_GRAPH_STATE_NS`

Kind: value.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L16).

```ts
declare const TASK_GRAPH_STATE_NS = "agent.taskGraphs";
```

## Symbol `TaskGraphContextState`

Kind: value.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L81).

```ts
declare const TaskGraphContextState: import("../conversations/conversation-records.ts").StateDefinition<TaskGraphState>;
```

Referenced declarations: [`StateDefinition`](../conversations/conversation-records.md#symbol-statedefinition), [`TaskGraphState`](task-graph.md#symbol-taskgraphstate).

## Symbol `TaskGraphFailurePolicy`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L23).

```ts
export type TaskGraphFailurePolicy = "failFast" | "skipDependents" | "continue";
```

## Symbol `TaskGraphNode`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L41).

```ts
export type TaskGraphNode<T extends ToolRegistration = ToolRegistration> = {
	readonly id: string;
	readonly title?: string;
	readonly role?: string;
	readonly dependsOn?: readonly string[];
	readonly agent?: AgentBlueprint<T> | AgentChange;
	readonly input: UserInput | ((deps: Readonly<Record<string, TaskGraphNodeResult>>) => UserInput);
	readonly metadata?: JsonObject;
};
```

Referenced declarations: [`AgentBlueprint`](../extensions/agent-definitions.md#symbol-agentblueprint), [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`TaskGraphNodeResult`](task-graph.md#symbol-taskgraphnoderesult), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`UserInput`](../conversations/conversation-records.md#symbol-userinput).

## Symbol `TaskGraphNodeResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L26).

```ts
export type TaskGraphNodeResult = {
	readonly id: string;
	readonly title?: string;
	readonly role?: string;
	readonly dependsOn: readonly string[];
	readonly status: TaskGraphNodeStatus;
	readonly conversationId?: ConversationId;
	readonly answerText?: string;
	readonly answer?: AssistantMessage;
	readonly error?: string;
	readonly startedAt?: number;
	readonly finishedAt?: number;
};
```

Referenced declarations: [`AssistantMessage`](../../ai/message-types.md#symbol-assistantmessage), [`ConversationId`](../conversations/record-ids.md#symbol-conversationid), [`TaskGraphNodeStatus`](task-graph.md#symbol-taskgraphnodestatus).

## Symbol `TaskGraphNodeStatus`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L21).

```ts
export type TaskGraphNodeStatus = "pending" | "running" | "completed" | "failed" | "skipped" | "cancelled";
```

## Symbol `TaskGraphOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L62).

```ts
export type TaskGraphOptions = {
	readonly id?: string;
	readonly maxConcurrency?: number;
	readonly maxDepth?: number;
	readonly failurePolicy?: TaskGraphFailurePolicy;
	readonly injectDependencyContext?: boolean;
	readonly parentConversation?: Conversation;
	readonly parentRunId?: string;
	readonly idempotencyKeyPrefix?: string;
	readonly onUpdate?: (snapshot: TaskGraphSnapshot) => void;
	readonly context?: Context;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`Conversation`](../runtime/agent-runtime.md#symbol-conversation), [`TaskGraphFailurePolicy`](task-graph.md#symbol-taskgraphfailurepolicy), [`TaskGraphSnapshot`](task-graph.md#symbol-taskgraphsnapshot).

## Symbol `TaskGraphSnapshot`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L52).

```ts
export type TaskGraphSnapshot = {
	readonly id: string;
	readonly status: "running" | "completed" | "failed" | "cancelled";
	readonly createdAt: number;
	readonly finishedAt?: number;
	readonly order: readonly string[];
	readonly nodes: Readonly<Record<string, TaskGraphNodeResult>>;
};
```

Referenced declarations: [`TaskGraphNodeResult`](task-graph.md#symbol-taskgraphnoderesult).

## Symbol `TaskGraphState`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L76).

```ts
export type TaskGraphState = {
	readonly graphs: Readonly<Record<string, TaskGraphSnapshot>>;
};
```

Referenced declarations: [`TaskGraphSnapshot`](task-graph.md#symbol-taskgraphsnapshot).

## Symbol `runTaskGraph`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L168).

```ts
export declare function runTaskGraph<T extends ToolRegistration = ToolRegistration>(runtime: AgentRuntime<T>, nodes: readonly TaskGraphNode<T>[], options?: TaskGraphOptions): Promise<TaskGraphSnapshot>;
```

Referenced declarations: [`AgentRuntime`](../runtime/agent-runtime.md#symbol-agentruntime), [`TaskGraphNode`](task-graph.md#symbol-taskgraphnode), [`TaskGraphOptions`](task-graph.md#symbol-taskgraphoptions), [`TaskGraphSnapshot`](task-graph.md#symbol-taskgraphsnapshot), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `validateTaskGraph`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/task-graph.ts#L113).

```ts
export declare function validateTaskGraph<T extends ToolRegistration = ToolRegistration>(nodes: readonly TaskGraphNode<T>[]): readonly string[];
```

Referenced declarations: [`TaskGraphNode`](task-graph.md#symbol-taskgraphnode), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
