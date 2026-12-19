# packages/agent/src/extensions/agent-definitions.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/agent-definitions.ts`](../../../../../packages/agent/src/extensions/agent-definitions.ts).

## Symbol `AgentBlueprint`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L52).

```ts
export type AgentBlueprint<T extends ToolRegistration = ToolRegistration> = {
	readonly name: string;
	readonly config: AgentState;
	readonly extensions: readonly Extension<T>[];
};
```

Referenced declarations: [`AgentState`](../agents/agent-options.md#symbol-agentstate), [`Extension`](agent-extension.md#symbol-extension), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `defineAgent`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L59).

```ts
export declare function defineAgent<T extends ToolRegistration = ToolRegistration>(options: {
	readonly name: string;
	readonly model?: AgentState["model"];
	readonly thinkingLevel?: AgentState["thinkingLevel"];
	readonly instructions?: string;
	readonly cwd?: string;
	readonly maxTurns?: number;
	readonly toolExecution?: AgentState["toolExecution"];
	readonly steeringMode?: AgentState["steeringMode"];
	readonly followUpMode?: AgentState["followUpMode"];
	readonly afterFailedRun?: AgentState["afterFailedRun"];
	readonly compaction?: AgentState["compaction"];
	readonly activeTools?: readonly string[];
	readonly extensions?: readonly Extension<NoInfer<T>>[];
	readonly tools?: readonly NoInfer<T>[];
	readonly sections?: readonly PromptSection<NoInfer<T>>[];
	readonly hooks?: Extension<NoInfer<T>>["hooks"];
}): AgentBlueprint<T>;
```

Referenced declarations: [`AgentBlueprint`](agent-definitions.md#symbol-agentblueprint), [`AgentState`](../agents/agent-options.md#symbol-agentstate), [`Extension`](agent-extension.md#symbol-extension), [`PromptSection`](hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `defineExtension`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L10).

```ts
export declare function defineExtension<T extends ToolRegistration = ToolRegistration>(extension: Extension<NoInfer<T>>): Extension<T>;
```

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `defineTool`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L17).

```ts
export declare function defineTool<P extends object, D extends EngineJsonValue = JsonValue, C extends EngineJsonValue = JsonValue, Schema extends TSchema = TSchema>(tool: ToolRegistration<P, D, C, Schema>): ToolRegistration<P, D, C, Schema>;
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `section`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L27).

```ts
export declare function section<T extends ToolRegistration = ToolRegistration>(key: string, render: PromptSection<NoInfer<T>>["render"], options?: {
	readonly tag?: boolean;
}): PromptSection<T>;
```

Referenced declarations: [`PromptSection`](hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `wrapSection`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L44).

```ts
export declare function wrapSection<T extends ToolRegistration = ToolRegistration>(key: string, wrap: (section: PromptSection<NoInfer<T>>) => PromptSection<NoInfer<T>>): Wrap<T>;
```

Referenced declarations: [`PromptSection`](hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`Wrap`](hooks.md#symbol-wrap).

## Symbol `wrapTool`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/agent-definitions.ts#L36).

```ts
export declare function wrapTool<T extends ToolRegistration = ToolRegistration>(tool: T | string, wrap: (tool: NoInfer<T>) => NoInfer<T>): Wrap<T>;
```

Referenced declarations: [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`Wrap`](hooks.md#symbol-wrap).
