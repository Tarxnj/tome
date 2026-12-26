# packages/mcp/src/server-manager.ts

[API index](../../README.md)

Source: [`packages/mcp/src/server-manager.ts`](../../../../packages/mcp/src/server-manager.ts).

## Symbol `McpManagedServerStatus`

Kind: type.

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L32).

```ts
export type McpManagedServerStatus = {
	readonly id: string;
	readonly extensionName: string;
	readonly connected: boolean;
	readonly serverName?: string;
	readonly toolCount: number;
	readonly resourceCount: number;
	readonly promptCount: number;
	readonly lastError?: string;
};
```

## Symbol `McpManager`

Kind: class.

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L65).

```ts
export declare class McpManager {
	constructor(options?: McpManagerOptions);
	addServer(options: McpServerEntryOptions): Promise<McpManagedServerStatus>;
	refreshServer(id: string): Promise<McpManagedServerStatus>;
	reconnect(id: string): Promise<McpManagedServerStatus>;
	removeServer(id: string): Promise<boolean>;
	client(id: string): McpClient | undefined;
	listServers(): readonly McpManagedServerStatus[];
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/mcp/src/server-manager.ts#L72) |
| `addServer` | [Source](../../../../packages/mcp/src/server-manager.ts#L78) |
| `refreshServer` | [Source](../../../../packages/mcp/src/server-manager.ts#L153) |
| `reconnect` | [Source](../../../../packages/mcp/src/server-manager.ts#L202) |
| `removeServer` | [Source](../../../../packages/mcp/src/server-manager.ts#L211) |
| `client` | [Source](../../../../packages/mcp/src/server-manager.ts#L260) |
| `listServers` | [Source](../../../../packages/mcp/src/server-manager.ts#L264) |
| `close` | [Source](../../../../packages/mcp/src/server-manager.ts#L268) |

Referenced declarations: [`McpClient`](client.md#symbol-mcpclient), [`McpManagedServerStatus`](server-manager.md#symbol-mcpmanagedserverstatus), [`McpManagerOptions`](server-manager.md#symbol-mcpmanageroptions), [`McpServerEntryOptions`](server-manager.md#symbol-mcpserverentryoptions).

## Symbol `McpManagerOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L59).

```ts
export type McpManagerOptions = {
	readonly registry?: Registry<ToolRegistration>;
	readonly onServerReload?: (status: McpManagedServerStatus) => void;
	readonly onError?: (serverId: string, error: unknown) => void;
};
```

Referenced declarations: [`McpManagedServerStatus`](server-manager.md#symbol-mcpmanagedserverstatus), [`Registry`](../agent/extensions/agent-extension.md#symbol-registry), [`ToolRegistration`](../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `McpServerEntryOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L14).

```ts
export type McpServerEntryOptions = Omit<CreateMcpExtensionOptions, "name"> & Pick<McpClientOptions, "clientInfo" | "clientCapabilities" | "requestTimeoutMs" | "maxCatalogBytes" | "protocol" | "inputHandlers" | "logLevel"> & {
	readonly id: string;
	/** Transport instance or factory (provide a factory to enable `reconnect()`). */
	readonly transport: McpTransport | (() => McpTransport);
	/** Automatically refresh and hot-reload on tools/resources/prompts list_changed notifications (default true). */
	readonly autoHotReload?: boolean;
};
```

Referenced declarations: [`CreateMcpExtensionOptions`](mcp-extension.md#symbol-createmcpextensionoptions), [`McpClientOptions`](client.md#symbol-mcpclientoptions), [`McpTransport`](mcp-messages.md#symbol-mcptransport).
