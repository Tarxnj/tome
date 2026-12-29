# packages/kit/src/client/terminal-editor.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-editor.ts`](../../../../../packages/kit/src/client/terminal-editor.ts).

## Symbol `Move`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-editor.ts#L4).

```ts
type Move = "left" | "right" | "home" | "end" | "up" | "down";
```

## Symbol `TerminalEditor`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/terminal-editor.ts#L7).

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
	get selectedText(): string;
	undo(): void;
	redo(): void;
	reset(): void;
	clear(): void;
	backspace(): void;
	delete(): void;
	eraseWord(): void;
	insert(input: string): void;
	get completionPrefix(): string | undefined;
	/** Extend an unselected draft at its end by the shared prefix of the matching single-line choices. */
	complete(choices: readonly string[]): readonly string[];
	move(direction: Move, extendSelection?: boolean): void;
	/** Set highlightSelection to emit inverse video around visible selected text. */
	render(width: number, rows: number, highlightSelection?: boolean): {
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
| `multiline` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L8) |
| `limit` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L9) |
| `constructor` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L17) |
| `text` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L22) |
| `overflow` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L25) |
| `selectedText` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L32) |
| `undo` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L48) |
| `redo` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L51) |
| `reset` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L54) |
| `clear` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L78) |
| `backspace` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L81) |
| `delete` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L85) |
| `eraseWord` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L89) |
| `insert` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L96) |
| `completionPrefix` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L114) |
| `complete` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L120) |
| `move` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L143) |
| `render` | [Source](../../../../../packages/kit/src/client/terminal-editor.ts#L172) |

Referenced declarations: [`Move`](terminal-editor.md#symbol-move).
