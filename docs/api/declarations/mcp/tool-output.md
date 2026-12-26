# packages/mcp/src/tool-output.ts

[API index](../../README.md)

Source: [`packages/mcp/src/tool-output.ts`](../../../../packages/mcp/src/tool-output.ts).

## Symbol `mcpToolOutput`

Kind: function.

[Source declaration](../../../../packages/mcp/src/tool-output.ts#L5).

```ts
export declare function mcpToolOutput(tool: McpToolDefinition, result: McpToolCallResult): {
	output: (ImageContent | TextContent)[];
	isError: boolean;
	structuredOutput?: import("@tome/spine/json").JsonValue;
};
```

Referenced declarations: [`ImageContent`](../ai/model-types.md#symbol-imagecontent), [`JsonValue`](../spine/json.md#symbol-jsonvalue), [`McpToolCallResult`](mcp-messages.md#symbol-mcptoolcallresult), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition), [`TextContent`](../ai/model-types.md#symbol-textcontent).
