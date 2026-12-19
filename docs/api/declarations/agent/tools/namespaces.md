# packages/agent/src/tools/namespaces.ts

[API index](../../../README.md)

Source: [`packages/agent/src/tools/namespaces.ts`](../../../../../packages/agent/src/tools/namespaces.ts).

## Symbol `toolNamespaces`

Kind: function.

[Source declaration](../../../../../packages/agent/src/tools/namespaces.ts#L5).

```ts
export declare function toolNamespaces(extensions: readonly Extension[]): {
	byTool: Map<string, ToolNamespace>;
	declared: Map<string, ToolNamespace>;
};
```

Referenced declarations: [`Extension`](../extensions/agent-extension.md#symbol-extension), [`ToolNamespace`](tool-execution.md#symbol-toolnamespace).
