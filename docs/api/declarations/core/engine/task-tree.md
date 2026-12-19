# packages/core/src/engine/task-tree.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/task-tree.ts`](../../../../../packages/core/src/engine/task-tree.ts).

## Symbol `TaskBlockedReason`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L5).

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

## Symbol `TaskNode`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L14).

```ts
export type TaskNode = RunRecord & {
	readonly input?: EngineJsonValue;
	readonly blocked: readonly TaskBlockedReason[];
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunRecord`](durable-engine.md#symbol-runrecord), [`TaskBlockedReason`](task-tree.md#symbol-taskblockedreason).

## Symbol `TaskTree`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L19).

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

## Symbol `taskTree`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/task-tree.ts#L28).

```ts
export declare function taskTree(records: readonly TaskNode[], rootRunId: string): TaskTree;
```

Referenced declarations: [`TaskNode`](task-tree.md#symbol-tasknode), [`TaskTree`](task-tree.md#symbol-tasktree).
