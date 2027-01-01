# packages/mcp/src/mcp-extension.ts

[API index](../../README.md)

Source: [`packages/mcp/src/mcp-extension.ts`](../../../../packages/mcp/src/mcp-extension.ts).

## Symbol `CreateMcpExtensionOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/mcp-extension.ts#L19).

```ts
export type CreateMcpExtensionOptions = {
	/** Extension name in tome's Registry (defaults to `mcp:<sanitized-server-name>`). */
	readonly name?: string;
	/** Tool name prefix (defaults to `mcp__<slug>__`). Pass `""` for unprefixed tool names. */
	readonly prefix?: string;
	/** Mark MCP tools as deferred so `@tome/tools` `tool_search` discovers them on demand via BM25. */
	readonly deferred?: boolean;
	/** Restrict who may invoke the MCP tools (e.g. `["tools"]` hides them from the model while allowing code mode / nested tools). */
	readonly callers?: readonly ("model" | "tools")[];
	/** Replay policy for remote MCP tools (defaults to `"unsafe"` unless `annotations.readOnlyHint` is true). */
	readonly replay?: "safe" | "unsafe" | "auto";
	/** Set "protocol" to pass public content blocks, structured content and error status to nested callers. */
	readonly nestedResults?: "auto" | "protocol";
	/** Excerpt and attachment policy for direct and nested calls. */
	readonly output?: Omit<McpOutputOptions, "readResourceTool">;
	readonly includeTools?: readonly string[];
	readonly excludeTools?: readonly string[];
	/** Expose `list_resources` / `read_resource` tools when server advertises resources capability (default true). */
	readonly exposeResources?: boolean;
	/** Expose `get_prompt` tool when server advertises prompts capability (default true). */
	readonly exposePrompts?: boolean;
	/** Include a prompt section when server instructions or prompts are present (default true). */
	readonly includeSection?: boolean;
};
```

Referenced declarations: [`McpOutputOptions`](tool-output.md#symbol-mcpoutputoptions).

## Symbol `createMcpExtension`

Kind: function.

[Source declaration](../../../../packages/mcp/src/mcp-extension.ts#L69).

```ts
export declare function createMcpExtension(client: McpClient, options?: CreateMcpExtensionOptions): Promise<{
	readonly extension: Extension<ToolRegistration>;
	readonly tools: readonly McpToolDefinition[];
	readonly resources: readonly McpResource[];
	readonly prompts: readonly McpPrompt[];
}>;
```

Referenced declarations: [`CreateMcpExtensionOptions`](mcp-extension.md#symbol-createmcpextensionoptions), [`Extension`](../agent/extensions/agent-extension.md#symbol-extension), [`McpClient`](client.md#symbol-mcpclient), [`McpPrompt`](mcp-messages.md#symbol-mcpprompt), [`McpResource`](mcp-messages.md#symbol-mcpresource), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition), [`ToolRegistration`](../agent/tools/tool-execution.md#symbol-toolregistration).
