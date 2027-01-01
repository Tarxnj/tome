# packages/mcp/src/tool-output.ts

[API index](../../README.md)

Source: [`packages/mcp/src/tool-output.ts`](../../../../packages/mcp/src/tool-output.ts).

## Symbol `McpOutputFile`

Kind: type.

[Source declaration](../../../../packages/mcp/src/tool-output.ts#L51).

```ts
export type McpOutputFile = {
	readonly callId?: string;
} & ({
	readonly kind: "text";
	readonly text: string;
} | {
	readonly kind: "binary";
	readonly index: number;
	readonly uri: string;
	readonly bytes: Uint8Array;
	readonly mimeType: string;
});
```

## Symbol `McpOutputOptions`

Kind: interface.

[Source declaration](../../../../packages/mcp/src/tool-output.ts#L62).

```ts
export interface McpOutputOptions {
	/** Name shown beside resource links when a reader is registered. */
	readonly readResourceTool?: string;
	/** Total UTF-8 budget for model-facing text. Defaults to the agent's tool budget. */
	readonly maxTextBytes?: number;
	/** Return a readable reference, or decline. The host chooses the destination and enforces access. */
	readonly save?: (file: McpOutputFile, signal?: AbortSignal) => Promise<string | undefined>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `readResourceTool` | [Source](../../../../packages/mcp/src/tool-output.ts#L64) |
| `maxTextBytes` | [Source](../../../../packages/mcp/src/tool-output.ts#L66) |
| `save` | [Source](../../../../packages/mcp/src/tool-output.ts#L68) |

Referenced declarations: [`McpOutputFile`](tool-output.md#symbol-mcpoutputfile).

## Symbol `createMcpOutput`

Kind: function.

[Source declaration](../../../../packages/mcp/src/tool-output.ts#L101).

```ts
export declare function createMcpOutput({ maxTextBytes, readResourceTool, save }?: McpOutputOptions): (tool: McpToolDefinition, result: McpToolCallResult, call?: {
	readonly signal?: AbortSignal;
	readonly callId?: string;
}) => Promise<{
	output: (ImageContent | TextContent)[];
	isError: boolean;
	structuredOutput?: import("@tome/kit/json").JsonValue;
}>;
```

Referenced declarations: [`ImageContent`](../ai/model-types.md#symbol-imagecontent), [`JsonValue`](../kit/json.md#symbol-jsonvalue), [`McpOutputOptions`](tool-output.md#symbol-mcpoutputoptions), [`McpToolCallResult`](mcp-messages.md#symbol-mcptoolcallresult), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition), [`TextContent`](../ai/model-types.md#symbol-textcontent).

## Symbol `mcpToolOutput`

Kind: function.

[Source declaration](../../../../packages/mcp/src/tool-output.ts#L18).

```ts
export declare function mcpToolOutput(tool: McpToolDefinition, result: McpToolCallResult): {
	output: (ImageContent | TextContent)[];
	isError: boolean;
	structuredOutput?: import("@tome/kit/json").JsonValue;
};
```

Referenced declarations: [`ImageContent`](../ai/model-types.md#symbol-imagecontent), [`JsonValue`](../kit/json.md#symbol-jsonvalue), [`McpToolCallResult`](mcp-messages.md#symbol-mcptoolcallresult), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition), [`TextContent`](../ai/model-types.md#symbol-textcontent).
