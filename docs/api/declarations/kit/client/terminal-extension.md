# packages/kit/src/client/terminal-extension.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-extension.ts`](../../../../../packages/kit/src/client/terminal-extension.ts).

## Symbol `TerminalAction`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-extension.ts#L12).

```ts
export interface TerminalAction extends TerminalChoice {
	run(signal: AbortSignal): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `run` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L13) |

Referenced declarations: [`TerminalChoice`](terminal-picker.md#symbol-terminalchoice).

## Symbol `TerminalExtension`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/terminal-extension.ts#L16).

```ts
export interface TerminalExtension {
	/** Override the default isolated worker from the optional @tome/codemode package. */
	readonly Sandbox?: new (options: {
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
| `Sandbox` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L18) |
| `source` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L29) |
| `read` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L30) |
| `submit` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L31) |
| `actions` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L32) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/terminal-extension.ts#L33) |

Referenced declarations: [`TerminalAction`](terminal-extension.md#symbol-terminalaction), [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).

## Symbol `launchTerminalExtension`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/terminal-extension.ts#L128).

```ts
export declare function launchTerminalExtension(extension: TerminalExtension, options?: TerminalOptions): Promise<void>;
```

Referenced declarations: [`TerminalExtension`](terminal-extension.md#symbol-terminalextension), [`TerminalOptions`](terminal-runner.md#symbol-terminaloptions).
