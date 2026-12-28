# packages/spine/src/client/terminal-picker.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/terminal-picker.ts`](../../../../../packages/spine/src/client/terminal-picker.ts).

## Symbol `TerminalChoice`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-picker.ts#L4).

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
| `id` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L5) |
| `label` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L6) |
| `hint` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L7) |

## Symbol `TerminalPicker`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-picker.ts#L10).

```ts
export interface TerminalPicker {
	readonly items: readonly TerminalChoice[];
	readonly empty: string;
	readonly filterable?: boolean;
	choose(id: string | null, signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `items` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L11) |
| `empty` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L12) |
| `filterable` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L13) |
| `choose` | [Source](../../../../../packages/spine/src/client/terminal-picker.ts#L14) |

Referenced declarations: [`TerminalChoice`](terminal-picker.md#symbol-terminalchoice).

## Symbol `terminalConfirm`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal-picker.ts#L18).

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
