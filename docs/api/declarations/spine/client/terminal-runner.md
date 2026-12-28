# packages/spine/src/client/terminal-runner.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/terminal-runner.ts`](../../../../../packages/spine/src/client/terminal-runner.ts).

## Symbol `TerminalApplication`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L16).

```ts
export interface TerminalApplication {
	/** Ctrl+O inserts a line. Bracketed paste retains line breaks. */
	readonly multiline?: boolean;
	/** Notify the launcher of a changed screen. The launcher coalesces calls during a read. */
	subscribe?(invalidate: () => void): () => void;
	read(signal: AbortSignal, size?: TerminalSize): Promise<TerminalScreen>;
	submit(line: string, signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `multiline` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L18) |
| `subscribe` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L20) |
| `read` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L21) |
| `submit` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L22) |

Referenced declarations: [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).

## Symbol `TerminalOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L78).

```ts
export interface TerminalOptions {
	/** Trusted 256-color palette indices. Omit for plain output. */
	theme?: TerminalTheme;
	signal?: AbortSignal;
	intervalMs?: number;
	input?: Readable & {
		isTTY: boolean;
		isRaw: boolean;
		setRawMode(raw: boolean): unknown;
	};
	output?: Writable & TerminalSize & {
		isTTY: boolean;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `theme` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L80) |
| `signal` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L81) |
| `intervalMs` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L82) |
| `input` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L83) |
| `output` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L84) |

Referenced declarations: [`TerminalSize`](terminal-runner.md#symbol-terminalsize), [`TerminalTheme`](terminal-runner.md#symbol-terminaltheme).

## Symbol `TerminalScreen`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L10).

```ts
export interface TerminalScreen {
	readonly title: string;
	readonly lines: readonly string[];
	readonly status: string;
	readonly picker?: TerminalPicker;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `title` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L11) |
| `lines` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L12) |
| `status` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L13) |
| `picker` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L14) |

Referenced declarations: [`TerminalPicker`](terminal-picker.md#symbol-terminalpicker).

## Symbol `TerminalSize`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L24).

```ts
export interface TerminalSize {
	columns: number;
	rows: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `columns` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L25) |
| `rows` | [Source](../../../../../packages/spine/src/client/terminal-runner.ts#L26) |

## Symbol `TerminalTheme`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L73).

```ts
export type TerminalTheme = Partial<Record<"title" | "prompt" | "status", number>>;
```

## Symbol `bindTerminal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L61).

```ts
export declare function bindTerminal<T>(source: ReadableState<T>, render: (snapshot: T, size: TerminalSize) => TerminalScreen, submit: TerminalApplication["submit"]): TerminalApplication;
```

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate), [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).

## Symbol `launchTerminal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L88).

```ts
export declare function launchTerminal(app: TerminalApplication, options?: TerminalOptions): Promise<void>;
```

Referenced declarations: [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalOptions`](terminal-runner.md#symbol-terminaloptions).

## Symbol `renderTerminal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal-runner.ts#L30).

```ts
export declare function renderTerminal(screen: TerminalScreen, size: TerminalSize, offset?: number, selection?: {
	filter: string;
	focus?: string;
}): string[];
```

Referenced declarations: [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).
