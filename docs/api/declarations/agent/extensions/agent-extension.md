# packages/agent/src/extensions/agent-extension.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/agent-extension.ts`](../../../../../packages/agent/src/extensions/agent-extension.ts).

## Symbol `Extension`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/agent-extension.ts#L8).

```ts
export type Extension<T extends ToolRegistration = ToolRegistration> = {
	readonly name: string;
	readonly namespace?: ToolNamespace;
	readonly namespaces?: readonly ToolNamespace[];
	readonly tools?: readonly T[];
	readonly sections?: readonly PromptSection<T>[];
	readonly hooks?: AgentHooks;
	readonly wraps?: readonly Wrap<T>[];
	readonly workflows?: readonly WorkflowDefinition[];
	readonly activities?: ActivityMap;
};
```

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`AgentHooks`](hooks.md#symbol-agenthooks), [`PromptSection`](hooks.md#symbol-promptsection), [`ToolNamespace`](../tools/tool-execution.md#symbol-toolnamespace), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition), [`Wrap`](hooks.md#symbol-wrap).

## Symbol `Registry`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/extensions/agent-extension.ts#L44).

```ts
export interface Registry<T extends ToolRegistration = ToolRegistration> extends RegistryReader<T> {
	install(extension: Extension<T>): Extension<T>;
	/** Remove the current registration by name, or only that specific instance when given a definition. */
	uninstall(extension: Extension<T> | string): boolean;
	reload(extensions: readonly Extension<T>[], options?: RegistryReloadOptions): readonly Extension<T>[];
	version(): number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `install` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L45) |
| `uninstall` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L47) |
| `reload` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L48) |
| `version` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L49) |

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`RegistryReader`](agent-extension.md#symbol-registryreader), [`RegistryReloadOptions`](agent-extension.md#symbol-registryreloadoptions), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `RegistryReader`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/extensions/agent-extension.ts#L29).

```ts
export interface RegistryReader<T extends ToolRegistration = ToolRegistration> {
	snapshot(): RegistrySnapshot<T>;
	/** Validate synchronously before publication. Throw to reject the batch. Nested changes are refused. */
	beforeChange?(validate: (next: RegistrySnapshot<T>) => void): () => void;
	subscribe(listener: () => void): () => void;
	version?(): number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `snapshot` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L30) |
| `beforeChange` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L32) |
| `subscribe` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L33) |
| `version` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L34) |

Referenced declarations: [`RegistrySnapshot`](agent-extension.md#symbol-registrysnapshot), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `RegistryReloadOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/agent-extension.ts#L38).

```ts
export type RegistryReloadOptions = {
	/** Remove installed extensions not present in the reloaded list (default false). */
	readonly replaceAll?: boolean;
};
```

## Symbol `RegistrySnapshot`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/extensions/agent-extension.ts#L21).

```ts
export interface RegistrySnapshot<T extends ToolRegistration = ToolRegistration> {
	installed(): readonly Extension<T>[];
	extension(name: string): Extension<T> | undefined;
	tools(): readonly {
		readonly extension: Extension<T>;
		readonly tool: T;
	}[];
	sections(): readonly {
		readonly extension: Extension<T>;
		readonly section: PromptSection<T>;
	}[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `installed` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L22) |
| `extension` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L23) |
| `tools` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L24) |
| `sections` | [Source](../../../../../packages/agent/src/extensions/agent-extension.ts#L25) |

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`PromptSection`](hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `ResolvedAgent`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/agent-extension.ts#L53).

```ts
export type ResolvedAgent<T extends ToolRegistration = ToolRegistration> = AgentState & {
	readonly thinkingLevel: ModelThinkingLevel;
	readonly extensions: readonly Extension<T>[];
	readonly tools: readonly T[];
	readonly callable: readonly T[];
	readonly deferred: readonly T[];
	readonly sections: readonly PromptSection<T>[];
};
```

Referenced declarations: [`AgentState`](../agents/agent-options.md#symbol-agentstate), [`Extension`](agent-extension.md#symbol-extension), [`ModelThinkingLevel`](../../ai/providers/model-schema.md#symbol-modelthinkinglevel), [`PromptSection`](hooks.md#symbol-promptsection), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
