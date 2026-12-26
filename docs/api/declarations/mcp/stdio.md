# packages/mcp/src/stdio.ts

[API index](../../README.md)

Source: [`packages/mcp/src/stdio.ts`](../../../../packages/mcp/src/stdio.ts).

## Symbol `StdioMcpTransport`

Kind: class.

[Source declaration](../../../../packages/mcp/src/stdio.ts#L26).

```ts
export declare class StdioMcpTransport implements McpTransport {
	lastError?: string;
	onmessage?: (message: McpTransportMessage) => void;
	onerror?: (error: Error) => void;
	onclose?: () => void;
	constructor(options: StdioMcpTransportOptions);
	protected get running(): boolean;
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
| `lastError` | [Source](../../../../packages/mcp/src/stdio.ts#L37) |
| `onmessage` | [Source](../../../../packages/mcp/src/stdio.ts#L42) |
| `onerror` | [Source](../../../../packages/mcp/src/stdio.ts#L43) |
| `onclose` | [Source](../../../../packages/mcp/src/stdio.ts#L44) |
| `constructor` | [Source](../../../../packages/mcp/src/stdio.ts#L46) |
| `running` | [Source](../../../../packages/mcp/src/stdio.ts#L67) |
| `stderr` | [Source](../../../../packages/mcp/src/stdio.ts#L71) |
| `start` | [Source](../../../../packages/mcp/src/stdio.ts#L75) |
| `send` | [Source](../../../../packages/mcp/src/stdio.ts#L159) |
| `close` | [Source](../../../../packages/mcp/src/stdio.ts#L173) |

Referenced declarations: [`McpTransport`](mcp-messages.md#symbol-mcptransport), [`McpTransportMessage`](mcp-messages.md#symbol-mcptransportmessage), [`StdioMcpTransportOptions`](stdio.md#symbol-stdiomcptransportoptions).

## Symbol `StdioMcpTransportOptions`

Kind: type.

[Source declaration](../../../../packages/mcp/src/stdio.ts#L6).

```ts
export type StdioMcpTransportOptions = {
	readonly command: string;
	readonly args?: readonly string[];
	readonly cwd?: string;
	readonly env?: Readonly<Record<string, string | undefined>>;
	/** Retain the last 16,384 characters by default. Set to zero to discard diagnostics. */
	readonly stderrLimitChars?: number;
	/** Maximum UTF-8 bytes in one line. Defaults to 16 MiB. */
	readonly maxMessageBytes?: number;
	/** Set false to skip merging process.env. Windows can still supply system variables. */
	readonly inheritEnv?: boolean;
	/** Accept diagnostic lines on stdout. Malformed JSON-RPC envelopes are still errors. */
	readonly ignoreNonRpcOutput?: boolean;
	/** Spawn a detached group and let the host stop the whole group at shutdown. */
	readonly stopProcessGroup?: (pid: number) => void | Promise<void>;
};
```
