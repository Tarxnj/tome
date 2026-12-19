# packages/tools/src/search/tool-search.ts

[API index](../../../README.md)

Source: [`packages/tools/src/search/tool-search.ts`](../../../../../packages/tools/src/search/tool-search.ts).

## Symbol `DEFAULT_TOOL_SEARCH_LIMIT`

Kind: value.

[Source declaration](../../../../../packages/tools/src/search/tool-search.ts#L7).

```ts
declare const DEFAULT_TOOL_SEARCH_LIMIT = 8;
```

## Symbol `TOOL_SEARCH_TOOL_NAME`

Kind: value.

[Source declaration](../../../../../packages/tools/src/search/tool-search.ts#L6).

```ts
declare const TOOL_SEARCH_TOOL_NAME = "tool_search";
```

## Symbol `ToolSearchToolDetails`

Kind: type.

[Source declaration](../../../../../packages/tools/src/search/tool-search.ts#L8).

```ts
export type ToolSearchToolDetails = {
	loaded: string[];
};
```

## Symbol `createToolSearchExtension`

Kind: function.

[Source declaration](../../../../../packages/tools/src/search/tool-search.ts#L92).

```ts
export declare function createToolSearchExtension(): import("@tome/agent").Extension<ToolRegistration>;
```

Referenced declarations: [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createToolSearchTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/search/tool-search.ts#L61).

```ts
export declare function createToolSearchTool(): ToolRegistration<Type.TObject<{
	query: Type.TString;
	limit: Type.TOptional<Type.TNumber>;
}>, import("@tome/core/json").JsonValue, import("@tome/core/json").JsonValue, Type.TSchema>;
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).
