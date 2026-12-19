# packages/mcp/src/server-manager.ts

[API index](../../README.md)

Source: [`packages/mcp/src/server-manager.ts`](../../../../packages/mcp/src/server-manager.ts).

## Symbol `McpManagedServerStatus`

Kind: type.

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L17).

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

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L48).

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
| `constructor` | [Source](../../../../packages/mcp/src/server-manager.ts#L54) |
| `addServer` | [Source](../../../../packages/mcp/src/server-manager.ts#L60) |
| `refreshServer` | [Source](../../../../packages/mcp/src/server-manager.ts#L124) |
| `reconnect` | [Source](../../../../packages/mcp/src/server-manager.ts#L163) |
| `removeServer` | [Source](../../../../packages/mcp/src/server-manager.ts#L174) |
| `client` | [Source](../../../../packages/mcp/src/server-manager.ts#L185) |
| `listServers` | [Source](../../../../packages/mcp/src/server-manager.ts#L189) |
| `close` | [Source](../../../../packages/mcp/src/server-manager.ts#L193) |

Referenced declarations: [`McpClient`](client.md#symbol-mcpclient), [`McpManagedServerStatus`](server-manager.md#symbol-mcpmanagedserverstatus), [`McpManagerOptions`](server-manager.md#symbol-mcpmanageroptions), [`McpServerEntryOptions`](server-manager.md#symbol-mcpserverentryoptions).

## Symbol `McpManagerOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L42).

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

[Source declaration](../../../../packages/mcp/src/server-manager.ts#L7).

```ts
export type McpServerEntryOptions = Omit<CreateMcpExtensionOptions, "name"> & {
	readonly id: string;
	/** Transport instance or factory (provide a factory to enable `reconnect()`). */
	readonly transport: McpTransport | (() => McpTransport);
	readonly clientInfo?: {
		readonly name: string;
		readonly version: string;
	};
	readonly requestTimeoutMs?: number;
	/** Automatically refresh and hot-reload on tools/resources/prompts list_changed notifications (default true). */
	readonly autoHotReload?: boolean;
};
```

Referenced declarations: [`CreateMcpExtensionOptions`](mcp-extension.md#symbol-createmcpextensionoptions), [`McpTransport`](mcp-messages.md#symbol-mcptransport).
