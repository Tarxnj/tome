# packages/environments/src/node/terminal-stream.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminal-stream.ts`](../../../../../packages/environments/src/node/terminal-stream.ts).

## Symbol `TerminalBuffer`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/terminal-stream.ts#L12).

```ts
export declare class TerminalBuffer {
	constructor(capacity?: number);
	get position(): number;
	append(chunk: Uint8Array): void;
	/** Return an owned copy suitable for sending asynchronously while output continues. */
	read(cursor?: number): TerminalSlice;
	/** Replay for a UTF-8 stream. Only skip continuation bytes after an overrun resets the decoder. */
	resume(cursor?: number): TerminalSlice;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L16) |
| `position` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L21) |
| `append` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L24) |
| `read` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L37) |
| `resume` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L51) |

Referenced declarations: [`TerminalSlice`](terminal-stream.md#symbol-terminalslice).

## Symbol `TerminalSlice`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/node/terminal-stream.ts#L2).

```ts
export interface TerminalSlice {
	readonly bytes: Buffer;
	/** Position of the first byte. */
	readonly offset: number;
	/** Cursor for the next read, including any output skipped since the requested position. */
	readonly next: number;
	readonly skipped: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `bytes` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L3) |
| `offset` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L5) |
| `next` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L7) |
| `skipped` | [Source](../../../../../packages/environments/src/node/terminal-stream.ts#L8) |
