# packages/mcp/src/stream.ts

[API index](../../README.md)

Source: [`packages/mcp/src/stream.ts`](../../../../packages/mcp/src/stream.ts).

## Symbol `StreamMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/stream.ts#L19).

```ts
export declare class StreamMcpTransport implements McpTransport {
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
	constructor(options: StreamMcpTransportOptions);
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
| `onmessage` | [Source](../../../../packages/mcp/src/stream.ts#L27) |
| `onerror` | [Source](../../../../packages/mcp/src/stream.ts#L28) |
| `onclose` | [Source](../../../../packages/mcp/src/stream.ts#L29) |
| `constructor` | [Source](../../../../packages/mcp/src/stream.ts#L31) |
| `start` | [Source](../../../../packages/mcp/src/stream.ts#L40) |
| `send` | [Source](../../../../packages/mcp/src/stream.ts#L50) |
| `close` | [Source](../../../../packages/mcp/src/stream.ts#L79) |

Referenced declarations: [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage), [`StreamMcpTransportOptions`](stream.md#symbol-streammcptransportoptions).

## Symbol `StreamMcpTransportOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/stream.ts#L5).

```ts
export type StreamMcpTransportOptions = {
	/** The server's stdout and stdin. Supply a new pair for each connection. */
	readonly readable: {
		readonly locked: boolean;
		getReader(): ReadableStreamDefaultReader<Uint8Array>;
	};
	readonly writable: {
		readonly locked: boolean;
		getWriter(): WritableStreamDefaultWriter<Uint8Array>;
	};
	readonly maxMessageBytes?: number;
	readonly ignoreNonRpcOutput?: boolean;
};
```
