# packages/spine/src/client/terminal.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/terminal.ts`](../../../../../packages/spine/src/client/terminal.ts).

## Symbol `TerminalApplication`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L28).

```ts
export interface TerminalApplication {
	read(signal: AbortSignal, size?: TerminalSize): Promise<TerminalScreen>;
	submit(line: string, signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/spine/src/client/terminal.ts#L29) |
| `submit` | [Source](../../../../../packages/spine/src/client/terminal.ts#L30) |

Referenced declarations: [`TerminalScreen`](terminal.md#symbol-terminalscreen), [`TerminalSize`](terminal.md#symbol-terminalsize).

## Symbol `TerminalExtension`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L293).

```ts
export interface TerminalExtension {
	readonly Sandbox: new (options: {
		timeoutMs: number;
		memoryLimitBytes: number;
	}) => {
		execute(source: string, options: {
			signal: AbortSignal;
			store: {
				view: unknown;
			};
		}): Promise<{
			ok: true;
			value: unknown;
		} | {
			ok: false;
		}>;
		close(): Promise<void>;
	};
	/** A JavaScript function body. Read the authorized JSON with load("view") and return a TerminalScreen. */
	readonly source: string;
	read(signal: AbortSignal): Promise<unknown>;
	submit: TerminalApplication["submit"];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `Sandbox` | [Source](../../../../../packages/spine/src/client/terminal.ts#L294) |
| `source` | [Source](../../../../../packages/spine/src/client/terminal.ts#L305) |
| `read` | [Source](../../../../../packages/spine/src/client/terminal.ts#L306) |
| `submit` | [Source](../../../../../packages/spine/src/client/terminal.ts#L307) |

Referenced declarations: [`TerminalApplication`](terminal.md#symbol-terminalapplication).

## Symbol `TerminalOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L68).

```ts
export interface TerminalOptions {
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
| `signal` | [Source](../../../../../packages/spine/src/client/terminal.ts#L69) |
| `intervalMs` | [Source](../../../../../packages/spine/src/client/terminal.ts#L70) |
| `input` | [Source](../../../../../packages/spine/src/client/terminal.ts#L71) |
| `output` | [Source](../../../../../packages/spine/src/client/terminal.ts#L72) |

Referenced declarations: [`TerminalSize`](terminal.md#symbol-terminalsize).

## Symbol `TerminalScreen`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L22).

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
| `title` | [Source](../../../../../packages/spine/src/client/terminal.ts#L23) |
| `lines` | [Source](../../../../../packages/spine/src/client/terminal.ts#L24) |
| `status` | [Source](../../../../../packages/spine/src/client/terminal.ts#L25) |
| `picker` | [Source](../../../../../packages/spine/src/client/terminal.ts#L26) |

Referenced declarations: [`TerminalPicker`](terminal-picker.md#symbol-terminalpicker).

## Symbol `TerminalSize`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L32).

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
| `columns` | [Source](../../../../../packages/spine/src/client/terminal.ts#L33) |
| `rows` | [Source](../../../../../packages/spine/src/client/terminal.ts#L34) |

## Symbol `launchTerminal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L76).

```ts
export declare function launchTerminal(app: TerminalApplication, options?: TerminalOptions): Promise<void>;
```

Referenced declarations: [`TerminalApplication`](terminal.md#symbol-terminalapplication), [`TerminalOptions`](terminal.md#symbol-terminaloptions).

## Symbol `launchTerminalExtension`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L323).

```ts
export declare function launchTerminalExtension(extension: TerminalExtension, options?: TerminalOptions): Promise<void>;
```

Referenced declarations: [`TerminalExtension`](terminal.md#symbol-terminalextension), [`TerminalOptions`](terminal.md#symbol-terminaloptions).

## Symbol `renderTerminal`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal.ts#L38).

```ts
export declare function renderTerminal(screen: TerminalScreen, size: TerminalSize, offset?: number, selection?: {
	filter: string;
	focus?: string;
}): string[];
```

Referenced declarations: [`TerminalScreen`](terminal.md#symbol-terminalscreen), [`TerminalSize`](terminal.md#symbol-terminalsize).
