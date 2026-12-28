# packages/spine/src/client/terminal-editor.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/terminal-editor.ts`](../../../../../packages/spine/src/client/terminal-editor.ts).

## Symbol `Move`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/terminal-editor.ts#L4).

```ts
type Move = "left" | "right" | "home" | "end" | "up" | "down";
```

## Symbol `TerminalEditor`

Kind: class.

[Source declaration](../../../../../packages/spine/src/client/terminal-editor.ts#L7).

```ts
export declare class TerminalEditor {
	readonly multiline: boolean;
	readonly limit: number;
	constructor({ multiline, limit }?: {
		multiline?: boolean;
		limit?: number;
	});
	get text(): string;
	get overflow(): boolean;
	undo(): void;
	redo(): void;
	reset(): void;
	clear(): void;
	backspace(): void;
	delete(): void;
	eraseWord(): void;
	insert(input: string): void;
	move(direction: Move): void;
	render(width: number, rows: number): {
		lines: string[];
		row: number;
		column: number;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `multiline` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L8) |
| `limit` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L9) |
| `constructor` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L16) |
| `text` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L21) |
| `overflow` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L24) |
| `undo` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L39) |
| `redo` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L42) |
| `reset` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L45) |
| `clear` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L67) |
| `backspace` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L70) |
| `delete` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L73) |
| `eraseWord` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L76) |
| `insert` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L82) |
| `move` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L106) |
| `render` | [Source](../../../../../packages/spine/src/client/terminal-editor.ts#L124) |

Referenced declarations: [`Move`](terminal-editor.md#symbol-move).
