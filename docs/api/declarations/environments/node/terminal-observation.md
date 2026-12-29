# packages/environments/src/node/terminal-observation.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminal-observation.ts`](../../../../../packages/environments/src/node/terminal-observation.ts).

## Symbol `TerminalObservation`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/node/terminal-observation.ts#L10).

```ts
export interface TerminalObservation {
	readonly cursor: TerminalReadCursor;
	readonly text: string;
	readonly skipped: number;
	readonly reset: boolean;
	readonly columns: number;
	readonly rows: number;
	readonly foreground: "shell" | "program" | "unknown";
	readonly command?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `cursor` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L11) |
| `text` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L12) |
| `skipped` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L13) |
| `reset` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L14) |
| `columns` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L15) |
| `rows` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L16) |
| `foreground` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L17) |
| `command` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L18) |

Referenced declarations: [`TerminalReadCursor`](terminal-observation.md#symbol-terminalreadcursor).

## Symbol `TerminalReadCursor`

Kind: interface.

[Source declaration](../../../../../packages/environments/src/node/terminal-observation.ts#L6).

```ts
export interface TerminalReadCursor extends TerminalCursor {
	readonly digest?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `digest` | [Source](../../../../../packages/environments/src/node/terminal-observation.ts#L7) |

Referenced declarations: [`TerminalCursor`](terminal-connection.md#symbol-terminalcursor).
