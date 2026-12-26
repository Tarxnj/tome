# packages/agent/src/workflows/index.ts

[API index](../../../README.md)

Source: [`packages/agent/src/workflows/index.ts`](../../../../../packages/agent/src/workflows/index.ts).

## Symbol `BUILTIN_WORKFLOWS`

Kind: value.

[Source declaration](../../../../../packages/agent/src/workflows/index.ts#L33).

```ts
declare const BUILTIN_WORKFLOWS: readonly [import("@tome/core/engine").WorkflowDefinition<import("../execution/workflow-steps.ts").AgentLoopInput, import("../execution/workflow-steps.ts").AgentLoopOutput, import("../execution/workflow-steps.ts").AgentActivityMap>, import("@tome/core/engine").WorkflowDefinition<import("../execution/workflow-steps.ts").ContextCompactionInput, import("../execution/workflow-steps.ts").ContextCompactionOutput, import("../execution/workflow-steps.ts").AgentActivityMap>, import("@tome/core/engine").WorkflowDefinition<import("../execution/workflow-steps.ts").NestedToolInput | {
	deadline: number;
}, import("@tome/core/engine").EngineJsonValue, import("../execution/workflow-steps.ts").AgentActivityMap>];
```

Referenced declarations: [`AgentActivityMap`](../execution/workflow-steps.md#symbol-agentactivitymap), [`AgentLoopInput`](../execution/workflow-steps.md#symbol-agentloopinput), [`AgentLoopOutput`](../execution/workflow-steps.md#symbol-agentloopoutput), [`ContextCompactionInput`](../execution/workflow-steps.md#symbol-contextcompactioninput), [`ContextCompactionOutput`](../execution/workflow-steps.md#symbol-contextcompactionoutput), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`NestedToolInput`](../execution/workflow-steps.md#symbol-nestedtoolinput), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).
