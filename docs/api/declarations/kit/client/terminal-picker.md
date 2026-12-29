# packages/kit/src/client/terminal-picker.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-picker.ts`](../../../../../packages/kit/src/client/terminal-picker.ts).

## Symbol `TerminalChoice`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-picker.ts#L4).

```ts
export interface TerminalChoice {
	readonly id: string;
	readonly label: string;
	readonly hint?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L5) |
| `label` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L6) |
| `hint` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L7) |

## Symbol `TerminalPicker`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-picker.ts#L10).

```ts
export interface TerminalPicker {
	readonly items: readonly TerminalChoice[];
	readonly empty: string;
	readonly filterable?: boolean;
	/** A new decision resets focus. The prompt and its choices must fit before selection. */
	readonly confirmation?: string;
	choose(id: string | null, signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `items` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L11) |
| `empty` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L12) |
| `filterable` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L13) |
| `confirmation` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L15) |
| `choose` | [Source](../../../../../packages/kit/src/client/terminal-picker.ts#L16) |

Referenced declarations: [`TerminalChoice`](terminal-picker.md#symbol-terminalchoice).

## Symbol `terminalConfirm`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-picker.ts#L20).

```ts
export declare function terminalConfirm(options: {
	title: string;
	message: string;
	confirm: string;
	cancel: string;
	choose: (accepted: boolean, signal: AbortSignal) => Promise<void>;
}): TerminalScreen;
```

Referenced declarations: [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen).
