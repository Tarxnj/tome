# packages/kit/src/client/terminal-keyboard.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-keyboard.ts`](../../../../../packages/kit/src/client/terminal-keyboard.ts).

## Symbol `TerminalKey`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-keyboard.ts#L2).

```ts
export interface TerminalKey {
	readonly name: string;
	readonly phase: "press" | "repeat" | "release";
	readonly text?: string;
	readonly codePoint?: number;
	readonly shifted?: number;
	readonly base?: number;
	readonly shift: boolean;
	readonly alt: boolean;
	readonly ctrl: boolean;
	readonly super: boolean;
	readonly hyper: boolean;
	readonly meta: boolean;
	readonly capsLock: boolean;
	readonly numLock: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L3) |
| `phase` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L4) |
| `text` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L5) |
| `codePoint` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L6) |
| `shifted` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L7) |
| `base` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L8) |
| `shift` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L9) |
| `alt` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L10) |
| `ctrl` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L11) |
| `super` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L12) |
| `hyper` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L13) |
| `meta` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L14) |
| `capsLock` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L15) |
| `numLock` | [Source](../../../../../packages/kit/src/client/terminal-keyboard.ts#L16) |

## Symbol `parseTerminalKey`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-keyboard.ts#L92).

```ts
export declare function parseTerminalKey(sequence: string): TerminalKey | undefined;
```

Referenced declarations: [`TerminalKey`](terminal-keyboard.md#symbol-terminalkey).
