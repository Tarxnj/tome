# packages/agent/src/execution/cleanup.ts

[API index](../../../README.md)

Source: [`packages/agent/src/execution/cleanup.ts`](../../../../../packages/agent/src/execution/cleanup.ts).

## Symbol `withCleanup`

Kind: function.

[Source declaration](../../../../../packages/agent/src/execution/cleanup.ts#L4).

```ts
export declare function withCleanup<A extends ActivityMap, T>(ctx: WorkflowContext<A>, body: (scope: WorkflowContext<A>) => Promise<T>): Promise<T>;
```

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`WorkflowContext`](../../core/engine/durable-engine.md#symbol-workflowcontext).
