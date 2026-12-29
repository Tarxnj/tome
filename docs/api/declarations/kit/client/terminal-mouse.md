# packages/kit/src/client/terminal-mouse.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-mouse.ts`](../../../../../packages/kit/src/client/terminal-mouse.ts).

## Symbol `TerminalMouseEvent`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-mouse.ts#L1).

```ts
export type TerminalMouseEvent = {
	readonly column: number;
	readonly row: number;
	readonly shift: boolean;
	readonly alt: boolean;
	readonly ctrl: boolean;
} & ({
	readonly kind: "wheel";
	readonly direction: "up" | "down";
} | {
	readonly kind: "press" | "release" | "move";
	readonly button: "left" | "middle" | "right" | "none";
});
```

## Symbol `parseTerminalMouse`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-mouse.ts#L13).

```ts
export declare function parseTerminalMouse(sequence: string): TerminalMouseEvent | undefined;
```

Referenced declarations: [`TerminalMouseEvent`](terminal-mouse.md#symbol-terminalmouseevent).
