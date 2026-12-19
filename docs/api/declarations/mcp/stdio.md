# packages/mcp/src/stdio.ts

[API index](../../README.md)

Source: [`packages/mcp/src/stdio.ts`](../../../../packages/mcp/src/stdio.ts).

## Symbol `StdioMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/stdio.ts#L17).

```ts
export declare class StdioMcpTransport implements McpTransport {
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
	constructor(options: StdioMcpTransportOptions);
	get stderr(): string;
	start(): Promise<void>;
	send(message: McpTransportMessage): Promise<void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onmessage` | [Source](../../../../packages/mcp/src/stdio.ts#L28) |
| `onerror` | [Source](../../../../packages/mcp/src/stdio.ts#L29) |
| `onclose` | [Source](../../../../packages/mcp/src/stdio.ts#L30) |
| `constructor` | [Source](../../../../packages/mcp/src/stdio.ts#L32) |
| `stderr` | [Source](../../../../packages/mcp/src/stdio.ts#L42) |
| `start` | [Source](../../../../packages/mcp/src/stdio.ts#L46) |
| `send` | [Source](../../../../packages/mcp/src/stdio.ts#L126) |
| `close` | [Source](../../../../packages/mcp/src/stdio.ts#L140) |

Referenced declarations: [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage), [`StdioMcpTransportOptions`](stdio.md#symbol-stdiomcptransportoptions).

## Symbol `StdioMcpTransportOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/stdio.ts#L5).

```ts
export type StdioMcpTransportOptions = {
	readonly command: string;
	readonly args?: readonly string[];
	readonly cwd?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	/** Retain the last 16,384 characters by default. Set to zero to discard diagnostics. */
	readonly stderrLimitChars?: number;
};
```
