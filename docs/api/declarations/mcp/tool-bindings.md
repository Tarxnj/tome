# packages/mcp/src/tool-bindings.ts

[API index](../../README.md)

Source: [`packages/mcp/src/tool-bindings.ts`](../../../../packages/mcp/src/tool-bindings.ts).

## Symbol `mcpToolBindings`

Kind: function.

[Source declaration](../../../../packages/mcp/src/tool-bindings.ts#L18).

```ts
export declare function mcpToolBindings(prefix: string, tools: readonly McpToolDefinition[], policy?: "auto" | "safe" | "unsafe"): Promise<{
	tool: McpToolDefinition;
	name: string;
	parameters: Record<string, unknown>;
	replay: "safe" | "unsafe";
	structuredOutputSchema?: Record<string, unknown>;
}[]>;
```

Referenced declarations: [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition).
