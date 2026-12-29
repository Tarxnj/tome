# packages/environments/src/node/terminal-connection.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminal-connection.ts`](../../../../../packages/environments/src/node/terminal-connection.ts).

## Symbol `AttachedShell`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/node/terminal-connection.ts#L42).

```ts
export interface AttachedShell extends TerminalCursor {
	/** The live stream starts after this position. */
	readonly end: number;
	readonly skipped: number;
	readonly columns: number;
	readonly rows: number;
	/** Bytes from offset to end, then live output, in order. */
	readonly output: AsyncIterable<Uint8Array>;
	write(input: Uint8Array): Promise<void>;
	resize(columns: number, rows: number): void;
	detach(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `end` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L44) |
| `skipped` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L45) |
| `columns` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L46) |
| `rows` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L47) |
| `output` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L49) |
| `write` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L50) |
| `resize` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L51) |
| `detach` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L52) |

Referenced declarations: [`TerminalCursor`](terminal-connection.md#symbol-terminalcursor).

## Symbol `TerminalCursor`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/node/terminal-connection.ts#L11).

```ts
export interface TerminalCursor {
	readonly instance: string;
	readonly offset: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `instance` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L12) |
| `offset` | [Source](../../../../../packages/environments/src/node/terminal-connection.ts#L13) |
