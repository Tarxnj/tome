# packages/mcp/src/transports.ts

[API index](../../README.md)

Source: [`packages/mcp/src/transports.ts`](../../../../packages/mcp/src/transports.ts).

## Symbol `HttpMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/transports.ts#L74).

```ts
export declare class HttpMcpTransport implements McpTransport {
	bindTools(tools: readonly McpToolDefinition[], report: (error: Error) => void): McpToolDefinition[];
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
	constructor(options: HttpMcpTransportOptions);
	get sessionId(): string | undefined;
	start(): Promise<void>;
	listen(request: AbortSignal, onResume?: () => void): Promise<void>;
	send(message: McpTransportMessage, options?: {
		readonly signal?: AbortSignal;
	}): Promise<void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `bindTools` | [Source](../../../../packages/mcp/src/transports.ts#L76) |
| `onmessage` | [Source](../../../../packages/mcp/src/transports.ts#L89) |
| `onerror` | [Source](../../../../packages/mcp/src/transports.ts#L90) |
| `onclose` | [Source](../../../../packages/mcp/src/transports.ts#L91) |
| `constructor` | [Source](../../../../packages/mcp/src/transports.ts#L93) |
| `sessionId` | [Source](../../../../packages/mcp/src/transports.ts#L105) |
| `start` | [Source](../../../../packages/mcp/src/transports.ts#L109) |
| `listen` | [Source](../../../../packages/mcp/src/transports.ts#L148) |
| `send` | [Source](../../../../packages/mcp/src/transports.ts#L175) |
| `close` | [Source](../../../../packages/mcp/src/transports.ts#L318) |

Referenced declarations: [`HttpMcpTransportOptions`](transports.md#symbol-httpmcptransportoptions), [`McpToolDefinition`](mcp-messages.md#symbol-mcptooldefinition), [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage).

## Symbol `HttpMcpTransportOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/transports.ts#L65).

```ts
export type HttpMcpTransportOptions = {
	readonly url: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly fetch?: typeof globalThis.fetch;
	readonly timeoutMs?: number;
	/** Maximum bytes per JSON response or individual event. Defaults to 16 MiB. */
	readonly maxMessageBytes?: number;
};
```

## Symbol `InMemoryMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/transports.ts#L20).

```ts
export declare class InMemoryMcpTransport implements McpTransport {
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
	static createLinkedPair(): [InMemoryMcpTransport, InMemoryMcpTransport];
	start(): Promise<void>;
	send(message: McpTransportMessage): Promise<void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onmessage` | [Source](../../../../packages/mcp/src/transports.ts#L23) |
| `onerror` | [Source](../../../../packages/mcp/src/transports.ts#L24) |
| `onclose` | [Source](../../../../packages/mcp/src/transports.ts#L25) |
| `createLinkedPair` | [Source](../../../../packages/mcp/src/transports.ts#L27) |
| `start` | [Source](../../../../packages/mcp/src/transports.ts#L35) |
| `send` | [Source](../../../../packages/mcp/src/transports.ts#L37) |
| `close` | [Source](../../../../packages/mcp/src/transports.ts#L49) |

Referenced declarations: [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage).

## Symbol `createInMemoryMcpPair`

Kind: function.

[Source declaration](../../../../packages/mcp/src/transports.ts#L61).

```ts
export declare function createInMemoryMcpPair(): [InMemoryMcpTransport, InMemoryMcpTransport];
```

Referenced declarations: [`InMemoryMcpTransport`](transports.md#symbol-inmemorymcptransport).
