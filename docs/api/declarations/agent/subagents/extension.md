# packages/agent/src/subagents/extension.ts

[API index](../../../README.md)

Source: [`packages/agent/src/subagents/extension.ts`](../../../../../packages/agent/src/subagents/extension.ts).

## Symbol `SubagentsExtensionOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/subagents/extension.ts#L38).

```ts
export type SubagentsExtensionOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly runtime: () => AgentRuntime<T>;
	readonly roles?: Readonly<Record<string, AgentBlueprint<T> | AgentChange>>;
	readonly maxDepth?: number;
	readonly maxConcurrency?: number;
	readonly name?: string;
};
```

Referenced declarations: [`AgentBlueprint`](../extensions/agent-definitions.md#symbol-agentblueprint), [`AgentChange`](../agents/agent-options.md#symbol-agentchange), [`AgentRuntime`](../runtime/agent-runtime.md#symbol-agentruntime), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `createSubagentsExtension`

Kind: function.

[Source declaration](../../../../../packages/agent/src/subagents/extension.ts#L47).

```ts
export declare function createSubagentsExtension<T extends ToolRegistration = ToolRegistration>(options: SubagentsExtensionOptions<T>): Extension<ToolRegistration>;
```

Referenced declarations: [`Extension`](../extensions/agent-extension.md#symbol-extension), [`SubagentsExtensionOptions`](extension.md#symbol-subagentsextensionoptions), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
