# packages/core/src/engine/workflow-revision.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/workflow-revision.ts`](../../../../../packages/core/src/engine/workflow-revision.ts).

## Symbol `workflowRevision`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-revision.ts#L7).

```ts
export declare function workflowRevision(definition: WorkflowDefinition): Promise<string>;
```

Referenced declarations: [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `workflowVersionGate`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-revision.ts#L21).

```ts
export declare function workflowVersionGate(workflow: string, changeId: string, min: number, max: number): {
	key: string;
	read: (value: unknown) => number;
	select: (sameRevision: boolean) => number;
};
```
