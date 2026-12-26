# packages/mcp/src/client.ts

[API index](../../README.md)

Source: [`packages/mcp/src/client.ts`](../../../../packages/mcp/src/client.ts).

## Symbol `McpClient`

Kind: class.

[Source declaration](../../../../packages/mcp/src/client.ts#L83).

```ts
export declare class McpClient {
	constructor(options: McpClientOptions);
	get connected(): boolean;
	get serverInfo(): McpServerInfo | undefined;
	get capabilities(): McpServerCapabilities | undefined;
	get instructions(): string | undefined;
	get protocolVersion(): string | undefined;
	/** Reconcile list snapshots after a stream was interrupted with the optional second callback. */
	onNotification(listener: (notification: JsonRpcNotification) => void, onResume?: () => void): () => void;
	/** Group list changes during a refresh and recheck all lists after a feed interruption. */
	onListChange(listener: (changed: ReadonlySet<McpCatalog>) => void | Promise<void>): () => void;
	onClose(listener: () => void): () => void;
	connect(options?: {
		readonly signal?: AbortSignal;
	}): Promise<McpInitializeResult>;
	request<R = unknown>(method: string, params?: Record<string, unknown>, options?: McpRequestOptions): Promise<R>;
	notify(method: string, params?: Record<string, unknown>, options?: {
		readonly signal?: AbortSignal;
	}): Promise<void>;
	ping(options?: {
		readonly signal?: AbortSignal;
	}): Promise<void>;
	listTools(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpToolDefinition[]>;
	callTool(name: string, args?: Record<string, unknown>, options?: McpInteractionOptions): Promise<McpToolCallResult>;
	listResources(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpResource[]>;
	listResourcesPage(options?: McpPageOptions): Promise<McpPage<McpResource>>;
	listResourceTemplates(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpResourceTemplate[]>;
	listResourceTemplatesPage(options?: McpPageOptions): Promise<McpPage<McpResourceTemplate>>;
	listResourceCatalog(options?: {
		readonly signal?: AbortSignal;
	}): Promise<{
		resources: readonly McpResource[];
		resourceTemplates: readonly McpResourceTemplate[];
	}>;
	readResource(uri: string, options?: McpInteractionOptions): Promise<readonly McpResourceContent[]>;
	listPrompts(options?: {
		readonly signal?: AbortSignal;
	}): Promise<readonly McpPrompt[]>;
	getPrompt(name: string, args?: Readonly<Record<string, string>>, options?: McpInteractionOptions): Promise<McpGetPromptResult>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/mcp/src/client.ts#L105) |
| `connected` | [Source](../../../../packages/mcp/src/client.ts#L139) |
| `serverInfo` | [Source](../../../../packages/mcp/src/client.ts#L143) |
| `capabilities` | [Source](../../../../packages/mcp/src/client.ts#L147) |
| `instructions` | [Source](../../../../packages/mcp/src/client.ts#L151) |
| `protocolVersion` | [Source](../../../../packages/mcp/src/client.ts#L155) |
| `onNotification` | [Source](../../../../packages/mcp/src/client.ts#L160) |
| `onListChange` | [Source](../../../../packages/mcp/src/client.ts#L170) |
| `onClose` | [Source](../../../../packages/mcp/src/client.ts#L258) |
| `connect` | [Source](../../../../packages/mcp/src/client.ts#L294) |
| `request` | [Source](../../../../packages/mcp/src/client.ts#L338) |
| `notify` | [Source](../../../../packages/mcp/src/client.ts#L416) |
| `ping` | [Source](../../../../packages/mcp/src/client.ts#L430) |
| `listTools` | [Source](../../../../packages/mcp/src/client.ts#L436) |
| `callTool` | [Source](../../../../packages/mcp/src/client.ts#L485) |
| `listResources` | [Source](../../../../packages/mcp/src/client.ts#L493) |
| `listResourcesPage` | [Source](../../../../packages/mcp/src/client.ts#L497) |
| `listResourceTemplates` | [Source](../../../../packages/mcp/src/client.ts#L501) |
| `listResourceTemplatesPage` | [Source](../../../../packages/mcp/src/client.ts#L505) |
| `listResourceCatalog` | [Source](../../../../packages/mcp/src/client.ts#L509) |
| `readResource` | [Source](../../../../packages/mcp/src/client.ts#L520) |
| `listPrompts` | [Source](../../../../packages/mcp/src/client.ts#L524) |
| `getPrompt` | [Source](../../../../packages/mcp/src/client.ts#L528) |
| `close` | [Source](../../../../packages/mcp/src/client.ts#L538) |

Referenced declarations: [`JsonRpcNotification`](mcp-messages.md#symbol-jsonrpcnotification), [`McpCatalog`](list-changes.md#symbol-mcpcatalog), [`McpClientOptions`](client.md#symbol-mcpclientoptions), [`McpGetPromptResult`](mcp-messages.md#symbol-mcpgetpromptresult), [`McpInitializeResult`](mcp-messages.md#symbol-mcpinitializeresult), [`McpInteractionOptions`](interactions.md#symbol-mcpinteractionoptions), [`McpPage`](mcp-messages.md#symbol-mcppage), [`McpPageOptions`](mcp-messages.md#symbol-mcppageoptions), [`McpPrompt`](mcp-messages.md#symbol-mcpprompt), [`McpRequestOptions`](progress.md#symbol-mcprequestoptions), [`McpResource`](mcp-messages.md#symbol-mcpresource), [`McpResourceContent`](mcp-messages.md#symbol-mcpresourcecontent), [`McpResourceTemplate`](mcp-messages.md#symbol-mcpresourcetemplate), [`McpServerCapabilities`](mcp-messages.md#symbol-mcpservercapabilities), [`McpServerInfo`](mcp-messages.md#symbol-mcpserverinfo), [`McpToolCallResult`](mcp-messages.md#symbol-mcptoolcallresult), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition).

## Symbol `McpClientOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/client.ts#L42).

```ts
export type McpClientOptions = {
	readonly transport: McpTransport;
	/** Auto starts with the session handshake, then discovers stateless peers that reject it. */
	readonly protocol?: "auto" | "session" | "stateless";
	/** Local input is never provided unless its handler is configured. */
	readonly inputHandlers?: McpInputHandlers;
	readonly logLevel?: "debug" | "info" | "notice" | "warning" | "error" | "critical" | "alert" | "emergency";
	/** Additional capabilities implemented by the caller, advertised with the handshake and stateless requests. */
	readonly clientCapabilities?: Readonly<Record<string, unknown>>;
	/** Receives failures outside the calling request, including observers and cleanup. */
	readonly onError?: (error: unknown) => void;
	readonly clientInfo?: {
		readonly name: string;
		readonly version: string;
	};
	readonly requestTimeoutMs?: number;
	/** Cumulative response budget for automatic catalog listing. Defaults to 16 MiB per list. */
	readonly maxCatalogBytes?: number;
};
```

Referenced declarations: [`McpInputHandlers`](interactions.md#symbol-mcpinputhandlers), [`McpTransport`](mcp-messages.md#symbol-mcptransport).
