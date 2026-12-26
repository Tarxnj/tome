# packages/agent/src/execution/workflow-definition.ts

[API index](../../../README.md)

Source: [`packages/agent/src/execution/workflow-definition.ts`](../../../../../packages/agent/src/execution/workflow-definition.ts).

## Symbol `defineWorkflow`

Kind: function.

[Source declaration](../../../../../packages/agent/src/execution/workflow-definition.ts#L4).

```ts
export declare function defineWorkflow<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue, A extends ActivityMap = ActivityMap>(definition: WorkflowDefinition<I, R, A>): WorkflowDefinition<I, R, A>;
```

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).
