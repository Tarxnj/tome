# packages/spine/src/client/terminal-extension.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/terminal-extension.ts`](../../../../../packages/spine/src/client/terminal-extension.ts).

## Symbol `TerminalAction`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-extension.ts#L10).

```ts
export interface TerminalAction extends TerminalChoice {
	run(signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `run` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L11) |

Referenced declarations: [`TerminalChoice`](terminal-picker.md#symbol-terminalchoice).

## Symbol `TerminalExtension`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/terminal-extension.ts#L14).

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
				size: TerminalSize;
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
	readonly actions?: readonly TerminalAction[];
	subscribe?(invalidate: () => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `Sandbox` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L15) |
| `source` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L26) |
| `read` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L27) |
| `submit` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L28) |
| `actions` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L29) |
| `subscribe` | [Source](../../../../../packages/spine/src/client/terminal-extension.ts#L30) |

Referenced declarations: [`TerminalAction`](terminal-extension.md#symbol-terminalaction), [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).

## Symbol `launchTerminalExtension`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/terminal-extension.ts#L102).

```ts
export declare function launchTerminalExtension(extension: TerminalExtension, options?: TerminalOptions): Promise<void>;
```

Referenced declarations: [`TerminalExtension`](terminal-extension.md#symbol-terminalextension), [`TerminalOptions`](terminal-runner.md#symbol-terminaloptions).
