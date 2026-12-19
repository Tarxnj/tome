# packages/mcp/src/client.ts

[API index](../../README.md)

Source: [`packages/mcp/src/client.ts`](../../../../packages/mcp/src/client.ts).

## Symbol `McpClient`

Kind: class.

[Source declaration](../../../../packages/mcp/src/client.ts#L56).

```ts
export declare class McpClient {
	constructor(options: McpClientOptions);
	get connected(): boolean;
	get serverInfo(): McpServerInfo | undefined;
	get capabilities(): McpServerCapabilities | undefined;
	get instructions(): string | undefined;
	get protocolVersion(): string | undefined;
	onNotification(listener: (notification: JsonRpcNotification) => void): () => void;
	onClose(listener: () => void): () => void;
	connect(options?: {
		readonly signal?: AbortSignal;
	}): Promise<McpInitializeResult>;
	request<R = unknown>(method: string, params?: Record<string, unknown>, options?: {
		readonly signal?: AbortSignal;
		readonly timeoutMs?: number;
	}): Promise<R>;
	notify(method: string, params?: Record<string, unknown>, options?: {
		readonly signal?: AbortSignal;
	}): Promise<void>;
	ping(options?: {
		readonly signal?: AbortSignal;
	}): Promise<void>;
	listTools(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpToolDefinition[]>;
	callTool(name: string, args?: Record<string, unknown>, options?: {
		readonly signal?: AbortSignal;
	}): Promise<McpToolCallResult>;
	listResources(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpResource[]>;
	readResource(uri: string, options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpResourceContent[]>;
	listPrompts(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpPrompt[]>;
	getPrompt(name: string, args?: Readonly<Record<string, string>>, options?: {
		readonly signal?: AbortSignal;
	}): Promise<McpGetPromptResult>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/mcp/src/client.ts#L73) |
| `connected` | [Source](../../../../packages/mcp/src/client.ts#L98) |
| `serverInfo` | [Source](../../../../packages/mcp/src/client.ts#L102) |
| `capabilities` | [Source](../../../../packages/mcp/src/client.ts#L106) |
| `instructions` | [Source](../../../../packages/mcp/src/client.ts#L110) |
| `protocolVersion` | [Source](../../../../packages/mcp/src/client.ts#L114) |
| `onNotification` | [Source](../../../../packages/mcp/src/client.ts#L118) |
| `onClose` | [Source](../../../../packages/mcp/src/client.ts#L125) |
| `connect` | [Source](../../../../packages/mcp/src/client.ts#L132) |
| `request` | [Source](../../../../packages/mcp/src/client.ts#L168) |
| `notify` | [Source](../../../../packages/mcp/src/client.ts#L232) |
| `ping` | [Source](../../../../packages/mcp/src/client.ts#L246) |
| `listTools` | [Source](../../../../packages/mcp/src/client.ts#L278) |
| `callTool` | [Source](../../../../packages/mcp/src/client.ts#L282) |
| `listResources` | [Source](../../../../packages/mcp/src/client.ts#L290) |
| `readResource` | [Source](../../../../packages/mcp/src/client.ts#L294) |
| `listPrompts` | [Source](../../../../packages/mcp/src/client.ts#L301) |
| `getPrompt` | [Source](../../../../packages/mcp/src/client.ts#L305) |
| `close` | [Source](../../../../packages/mcp/src/client.ts#L315) |

Referenced declarations: [`JsonRpcNotification`](mcp-messages.md#symbol-jsonrpcnotification), [`McpClientOptions`](client.md#symbol-mcpclientoptions), [`McpGetPromptResult`](mcp-messages.md#symbol-mcpgetpromptresult), [`McpInitializeResult`](mcp-messages.md#symbol-mcpinitializeresult), [`McpPrompt`](mcp-messages.md#symbol-mcpprompt), [`McpResource`](mcp-messages.md#symbol-mcpresource), [`McpResourceContent`](mcp-messages.md#symbol-mcpresourcecontent), [`McpServerCapabilities`](mcp-messages.md#symbol-mcpservercapabilities), [`McpServerInfo`](mcp-messages.md#symbol-mcpserverinfo), [`McpToolCallResult`](mcp-messages.md#symbol-mcptoolcallresult), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition).

## Symbol `McpClientOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/client.ts#L31).

```ts
export type McpClientOptions = {
	readonly transport: McpTransport;
	/** Receives failures outside the calling request, including observers and cleanup. */
	readonly onError?: (error: unknown) => void;
	readonly clientInfo?: {
		readonly name: string;
		readonly version: string;
	};
	readonly requestTimeoutMs?: number;
};
```

Referenced declarations: [`McpTransport`](mcp-messages.md#symbol-mcptransport).
