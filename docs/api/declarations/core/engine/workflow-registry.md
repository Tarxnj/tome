# packages/core/src/engine/workflow-registry.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/workflow-registry.ts`](../../../../../packages/core/src/engine/workflow-registry.ts).

## Symbol `registerWorkflowDefinitions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-registry.ts#L7).

```ts
export declare function registerWorkflowDefinitions(registry: Map<string, Map<number, WorkflowDefinition>>, workflows: readonly WorkflowDefinition[], activities?: ActivityMap): ActivityMap;
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `selectWorkflowVersion`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-registry.ts#L52).

```ts
export declare function selectWorkflowVersion(versions: ReadonlyMap<number, WorkflowDefinition> | undefined, version?: number): WorkflowDefinition | undefined;
```

Referenced declarations: [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).
