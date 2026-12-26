# packages/core/src/engine/task-tree.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/task-tree.ts`](../../../../../packages/core/src/engine/task-tree.ts).

## Symbol `ActiveRunRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L101).

```ts
export type ActiveRunRow = Pick<RunSummaryRow, "run_id" | "workflow" | "status" | "parent_run_id" | "parent_close_policy" | "supervision"> & WaitRow & {
	conversation_id: unknown;
};
```

Referenced declarations: [`RunSummaryRow`](run-record.md#symbol-runsummaryrow), [`WaitRow`](persisted-records.md#symbol-waitrow).

## Symbol `TaskBlockedReason`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L6).

```ts
export type TaskBlockedReason = {
	readonly kind: "sleep";
	readonly until: number;
} | {
	readonly kind: "signal";
	readonly subscriptions: readonly SignalSubscription[];
} | {
	readonly kind: "children";
	readonly runIds: readonly string[];
} | {
	readonly kind: "definition";
	readonly workflow: string;
	readonly activities?: readonly string[];
} | {
	readonly kind: "concurrency";
	readonly key: string;
} | {
	readonly kind: "suspended";
} | {
	readonly kind: "unknown";
};
```

Referenced declarations: [`SignalSubscription`](durable-engine.md#symbol-signalsubscription).

## Symbol `TaskGraph`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L20).

```ts
export type TaskGraph = {
	readonly rootRunIds: readonly string[];
	readonly nodes: readonly (Pick<TaskNode, "runId" | "workflow" | "status" | "parentRunId" | "parentClosePolicy" | "blocked"> & {
		readonly conversationId?: number;
	})[];
};
```

Referenced declarations: [`TaskNode`](task-tree.md#symbol-tasknode).

## Symbol `TaskNode`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L15).

```ts
export type TaskNode = RunRecord & {
	readonly input?: EngineJsonValue;
	readonly blocked: readonly TaskBlockedReason[];
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunRecord`](durable-engine.md#symbol-runrecord), [`TaskBlockedReason`](task-tree.md#symbol-taskblockedreason).

## Symbol `TaskTree`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L128).

```ts
export type TaskTree = {
	readonly rootRunId: string;
	readonly missing: boolean;
	readonly nodes: readonly TaskNode[];
	/** Detached children are links at the ownership boundary, not members of the owned tree. */
	readonly detachedRunIds: readonly string[];
};
```

Referenced declarations: [`TaskNode`](task-tree.md#symbol-tasknode).

## Symbol `persistedTaskGraph`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L106).

```ts
export declare function persistedTaskGraph(rows: readonly ActiveRunRow[], waits: Parameters<typeof persistedTaskNodes>[1]): TaskGraph;
```

Referenced declarations: [`ActiveRunRow`](task-tree.md#symbol-activerunrow), [`TaskGraph`](task-tree.md#symbol-taskgraph), [`persistedTaskNodes`](task-tree.md#symbol-persistedtasknodes).

## Symbol `persistedTaskNodes`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L59).

```ts
export declare function persistedTaskNodes(records: readonly (RunRecord & Pick<PersistedRunRecord, "input" | "wakeAt" | "waitingSignals" | "waitingActivities" | "blockedKey">)[], waits: readonly {
	readonly waiter_run_id: string;
	readonly target_run_id: string;
}[]): TaskNode[];
```

Referenced declarations: [`PersistedRunRecord`](run-record.md#symbol-persistedrunrecord), [`RunRecord`](durable-engine.md#symbol-runrecord), [`TaskNode`](task-tree.md#symbol-tasknode).

## Symbol `persistedTaskTree`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L137).

```ts
export declare function persistedTaskTree(rootRunId: string, owned: readonly PersistedRunRecord[], edges: readonly {
	waiter_run_id: string;
	target_run_id: string;
	detached: number;
}[]): TaskTree;
```

Referenced declarations: [`PersistedRunRecord`](run-record.md#symbol-persistedrunrecord), [`TaskTree`](task-tree.md#symbol-tasktree).

## Symbol `taskGraph`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L35).

```ts
export declare function taskGraph(records: readonly TaskNode[]): TaskGraph;
```

Referenced declarations: [`TaskGraph`](task-tree.md#symbol-taskgraph), [`TaskNode`](task-tree.md#symbol-tasknode).

## Symbol `taskTree`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L154).

```ts
export declare function taskTree(records: readonly TaskNode[], rootRunId: string): TaskTree;
```

Referenced declarations: [`TaskNode`](task-tree.md#symbol-tasknode), [`TaskTree`](task-tree.md#symbol-tasktree).
