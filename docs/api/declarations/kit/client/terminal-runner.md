# packages/kit/src/client/terminal-runner.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-runner.ts`](../../../../../packages/kit/src/client/terminal-runner.ts).

## Symbol `TerminalApplication`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L31).

```ts
export interface TerminalApplication {
	/** Tab extends a nonempty draft from these choices. Pickers and dialogs keep their own input. */
	readonly completions?: readonly string[] | ((prefix: string, signal: AbortSignal) => readonly string[] | Promise<readonly string[]>);
	/** Receive enhanced keyboard reports outside dialogs and paste. Return true to consume a key. */
	onKey?(key: TerminalKey): boolean;
	/** Closing the owner also ends any active terminal, including a pending read. */
	readonly signal?: AbortSignal;
	/** Release resources when the launcher exits, including failed startup. */
	close?(): void | Promise<void>;
	/** Ctrl+O or a reported Shift+Enter inserts a line. Bracketed paste retains line breaks. */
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
| `completions` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L33) |
| `onKey` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L37) |
| `signal` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L39) |
| `close` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L41) |
| `multiline` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L43) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L45) |
| `read` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L46) |
| `submit` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L47) |

Referenced declarations: [`TerminalKey`](terminal-keyboard.md#symbol-terminalkey), [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).

## Symbol `TerminalOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L88).

```ts
export interface TerminalOptions {
	/** Render one accessible snapshot without changing terminal modes. */
	mode?: "interactive" | "plain";
	capabilities?: Partial<TerminalCapabilities>;
	mouse?: boolean;
	/** Enable extended reporting on a terminal supporting the Kitty keyboard protocol. */
	keyboard?: "standard" | "kitty";
	/** Trusted 256-color palette indices. Omit for plain output. */
	theme?: TerminalTheme;
	signal?: AbortSignal;
	intervalMs?: number;
	input?: Readable & {
		isTTY: boolean;
		isRaw: boolean;
		setRawMode(raw: boolean): unknown;
	};
	/** A plain snapshot can target any writable stream. Missing dimensions default to 80 by 24. */
	output?: Writable & Partial<TerminalSize> & {
		isTTY?: boolean;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `mode` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L90) |
| `capabilities` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L91) |
| `mouse` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L92) |
| `keyboard` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L94) |
| `theme` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L96) |
| `signal` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L97) |
| `intervalMs` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L98) |
| `input` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L99) |
| `output` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L101) |

Referenced declarations: [`TerminalCapabilities`](terminal-content.md#symbol-terminalcapabilities), [`TerminalSize`](terminal-runner.md#symbol-terminalsize), [`TerminalTheme`](terminal-runner.md#symbol-terminaltheme).

## Symbol `TerminalOverlay`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L15).

```ts
export interface TerminalOverlay {
	readonly id: string;
	readonly screen: Omit<TerminalScreen, "overlay">;
	readonly width?: number;
	readonly height?: number;
	submit?(line: string, signal: AbortSignal): Promise<void>;
	dismiss?(signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L16) |
| `screen` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L17) |
| `width` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L18) |
| `height` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L19) |
| `submit` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L20) |
| `dismiss` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L21) |

Referenced declarations: [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen).

## Symbol `TerminalScreen`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L23).

```ts
export interface TerminalScreen {
	readonly content?: TerminalContent;
	readonly overlay?: TerminalOverlay;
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
| `content` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L24) |
| `overlay` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L25) |
| `title` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L26) |
| `lines` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L27) |
| `status` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L28) |
| `picker` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L29) |

Referenced declarations: [`TerminalContent`](terminal-content.md#symbol-terminalcontent), [`TerminalOverlay`](terminal-runner.md#symbol-terminaloverlay), [`TerminalPicker`](terminal-picker.md#symbol-terminalpicker).

## Symbol `TerminalSize`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L49).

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
| `columns` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L50) |
| `rows` | [Source](../../../../../packages/kit/src/client/terminal-runner.ts#L51) |

## Symbol `TerminalTheme`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L83).

```ts
export type TerminalTheme = Partial<Record<"title" | "prompt" | "status", number>>;
```

## Symbol `bindTerminal`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L71).

```ts
export declare function bindTerminal<T>(source: ReadableState<T>, render: (snapshot: T, size: TerminalSize) => TerminalScreen, submit: TerminalApplication["submit"]): TerminalApplication;
```

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate), [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).

## Symbol `launchTerminal`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L105).

```ts
export declare function launchTerminal(app: TerminalApplication, options?: TerminalOptions): Promise<void>;
```

Referenced declarations: [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalOptions`](terminal-runner.md#symbol-terminaloptions).

## Symbol `renderTerminal`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-runner.ts#L55).

```ts
export declare function renderTerminal(screen: TerminalScreen, size: TerminalSize, offset?: number, selection?: {
	filter: string;
	focus?: string;
}): string[];
```

Referenced declarations: [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).
