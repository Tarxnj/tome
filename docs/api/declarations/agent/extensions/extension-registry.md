# packages/agent/src/extensions/extension-registry.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/extension-registry.ts`](../../../../../packages/agent/src/extensions/extension-registry.ts).

## Symbol `createRegistry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/extension-registry.ts#L104).

```ts
export declare function createRegistry<T extends ToolRegistration = ToolRegistration>(initial?: readonly Extension<T>[]): Registry<T>;
```

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`Registry`](agent-extension.md#symbol-registry), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
