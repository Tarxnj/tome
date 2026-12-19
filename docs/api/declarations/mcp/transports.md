# packages/mcp/src/transports.ts

[API index](../../README.md)

Source: [`packages/mcp/src/transports.ts`](../../../../packages/mcp/src/transports.ts).

## Symbol `HttpMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/transports.ts#L81).

```ts
export declare class HttpMcpTransport implements McpTransport {
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
	constructor(options: HttpMcpTransportOptions);
	get sessionId(): string | undefined;
	start(): Promise<void>;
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
| `onmessage` | [Source](../../../../packages/mcp/src/transports.ts#L91) |
| `onerror` | [Source](../../../../packages/mcp/src/transports.ts#L92) |
| `onclose` | [Source](../../../../packages/mcp/src/transports.ts#L93) |
| `constructor` | [Source](../../../../packages/mcp/src/transports.ts#L95) |
| `sessionId` | [Source](../../../../packages/mcp/src/transports.ts#L102) |
| `start` | [Source](../../../../packages/mcp/src/transports.ts#L106) |
| `send` | [Source](../../../../packages/mcp/src/transports.ts#L111) |
| `close` | [Source](../../../../packages/mcp/src/transports.ts#L221) |

Referenced declarations: [`HttpMcpTransportOptions`](transports.md#symbol-httpmcptransportoptions), [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage).

## Symbol `HttpMcpTransportOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/transports.ts#L56).

```ts
export type HttpMcpTransportOptions = {
	readonly url: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly fetch?: typeof globalThis.fetch;
	readonly timeoutMs?: number;
};
```

## Symbol `InMemoryMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/transports.ts#L11).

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
| `onmessage` | [Source](../../../../packages/mcp/src/transports.ts#L14) |
| `onerror` | [Source](../../../../packages/mcp/src/transports.ts#L15) |
| `onclose` | [Source](../../../../packages/mcp/src/transports.ts#L16) |
| `createLinkedPair` | [Source](../../../../packages/mcp/src/transports.ts#L18) |
| `start` | [Source](../../../../packages/mcp/src/transports.ts#L26) |
| `send` | [Source](../../../../packages/mcp/src/transports.ts#L28) |
| `close` | [Source](../../../../packages/mcp/src/transports.ts#L40) |

Referenced declarations: [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage).

## Symbol `createInMemoryMcpPair`

Kind: function.

[Source declaration](../../../../packages/mcp/src/transports.ts#L52).

```ts
export declare function createInMemoryMcpPair(): [InMemoryMcpTransport, InMemoryMcpTransport];
```

Referenced declarations: [`InMemoryMcpTransport`](transports.md#symbol-inmemorymcptransport).
