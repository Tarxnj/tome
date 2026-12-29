# packages/kit/src/client/terminal-layout.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-layout.ts`](../../../../../packages/kit/src/client/terminal-layout.ts).

## Symbol `TerminalAlignment`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L5).

```ts
export type TerminalAlignment = "left" | "center" | "right";
```

## Symbol `TerminalBlock`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L4).

```ts
export type TerminalBlock = (width: number) => readonly string[];
```

## Symbol `TerminalColumn`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L6).

```ts
export type TerminalColumn = {
	readonly title: string;
	readonly align?: TerminalAlignment;
};
```

Referenced declarations: [`TerminalAlignment`](terminal-layout.md#symbol-terminalalignment).

## Symbol `terminalBox`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L53).

```ts
export declare function terminalBox(title: string, body: TerminalBlock): TerminalBlock;
```

Referenced declarations: [`TerminalBlock`](terminal-layout.md#symbol-terminalblock).

## Symbol `terminalColumns`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L30).

```ts
export declare function terminalColumns(blocks: readonly TerminalBlock[], options?: {
	minWidth?: number;
	gap?: number;
}): TerminalBlock;
```

Referenced declarations: [`TerminalBlock`](terminal-layout.md#symbol-terminalblock).

## Symbol `terminalProgress`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L123).

```ts
export declare function terminalProgress(fraction: number): TerminalBlock;
```

Referenced declarations: [`TerminalBlock`](terminal-layout.md#symbol-terminalblock).

## Symbol `terminalStack`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L25).

```ts
export declare function terminalStack(...blocks: readonly TerminalBlock[]): TerminalBlock;
```

Referenced declarations: [`TerminalBlock`](terminal-layout.md#symbol-terminalblock).

## Symbol `terminalTable`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L67).

```ts
export declare function terminalTable(headers: readonly TerminalColumn[], rows: readonly (readonly (string | number | boolean | null)[])[], options?: {
	wrap?: boolean;
}): TerminalBlock;
```

Referenced declarations: [`TerminalBlock`](terminal-layout.md#symbol-terminalblock), [`TerminalColumn`](terminal-layout.md#symbol-terminalcolumn).

## Symbol `terminalTabs`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L117).

```ts
export declare function terminalTabs(labels: readonly string[], selected: number): TerminalBlock;
```

Referenced declarations: [`TerminalBlock`](terminal-layout.md#symbol-terminalblock).

## Symbol `terminalText`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-layout.ts#L15).

```ts
export declare function terminalText(text: string, options?: {
	wrap?: boolean;
	align?: TerminalAlignment;
}): TerminalBlock;
```

Referenced declarations: [`TerminalAlignment`](terminal-layout.md#symbol-terminalalignment), [`TerminalBlock`](terminal-layout.md#symbol-terminalblock).
