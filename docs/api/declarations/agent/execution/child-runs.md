# packages/agent/src/execution/child-runs.ts

[API index](../../../README.md)

Source: [`packages/agent/src/execution/child-runs.ts`](../../../../../packages/agent/src/execution/child-runs.ts).

## Symbol `joinChildren`

Kind: function.

[Source declaration](../../../../../packages/agent/src/execution/child-runs.ts#L32).

```ts
export declare function joinChildren<R extends EngineJsonValue = EngineJsonValue>(ctx: WorkflowContext, stepKey: string, children: readonly ChildRunHandle<R>[], options?: {
	readonly policy?: "allSettled" | "failFast";
}): Promise<readonly RunOutcome<R>[]>;
```

Referenced declarations: [`ChildRunHandle`](../../core/engine/durable-engine.md#symbol-childrunhandle), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`WorkflowContext`](../../core/engine/durable-engine.md#symbol-workflowcontext).

## Symbol `waitForAnyChild`

Kind: function.

[Source declaration](../../../../../packages/agent/src/execution/child-runs.ts#L12).

```ts
export declare function waitForAnyChild<R extends EngineJsonValue = EngineJsonValue>(ctx: Pick<WorkflowContext, "waitForChild" | "waitForAnyChild">, stepKey: string, runIds: readonly string[]): Promise<ChildRunSelection<R>>;
```

Referenced declarations: [`ChildRunSelection`](../../core/engine/durable-engine.md#symbol-childrunselection), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`WorkflowContext`](../../core/engine/durable-engine.md#symbol-workflowcontext).
