# packages/tools/src/coding/index.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/index.ts`](../../../../../packages/tools/src/coding/index.ts).

## Symbol `CodingTools`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/index.ts#L53).

```ts
declare const CodingTools: import("@tome/agent").Extension<import("@tome/agent").ToolRegistration>;
```

Referenced declarations: [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `ReadOnlyTools`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/index.ts#L45).

```ts
declare const ReadOnlyTools: import("@tome/agent").Extension<import("@tome/agent").ToolRegistration>;
```

Referenced declarations: [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createCodingTools`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/index.ts#L47).

```ts
export declare function createCodingTools(options?: Omit<ReadToolOptions, "resolvePath">): import("@tome/agent").Extension<import("@tome/agent").ToolRegistration>;
```

Referenced declarations: [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension), [`ReadToolOptions`](read.md#symbol-readtooloptions), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createReadOnlyTools`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/index.ts#L39).

```ts
export declare function createReadOnlyTools(options?: ReadToolOptions): import("@tome/agent").Extension<import("@tome/agent").ToolRegistration>;
```

Referenced declarations: [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension), [`ReadToolOptions`](read.md#symbol-readtooloptions), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).
