# packages/environments/src/node/terminals.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminals.ts`](../../../../../packages/environments/src/node/terminals.ts).

## Symbol `TerminalSessions`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/terminals.ts#L42).

```ts
export declare class TerminalSessions {
	constructor(options: {
		scope: string;
		cwd: string;
		directory?: string;
		env?: Record<string, string | undefined>;
		remote?: ExecutionEnv;
	});
	list(): Promise<string[]>;
	open(name: string): Promise<void>;
	read(name: string, lines?: number): Promise<string>;
	/** Return text since a previous observation, or all retained text on the first call. */
	observe(name: string, cursor?: TerminalReadCursor, signal?: AbortSignal): Promise<TerminalObservation>;
	/** Return the rendered tmux pane, excluding scrollback. The built-in service exposes a transcript only. */
	capture(name: string): Promise<string | undefined>;
	/** Type text followed by an optional key. Use Enter to submit the line. */
	send(name: string, text: string, key?: keyof typeof keys): Promise<void>;
	/** Attach to a built-in session by byte position. Detaching leaves the program alive. */
	connect(name: string, cursor?: TerminalCursor): Promise<AttachedShell>;
	attach(name: string): string[];
	close(name: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/environments/src/node/terminals.ts#L48) |
| `list` | [Source](../../../../../packages/environments/src/node/terminals.ts#L103) |
| `open` | [Source](../../../../../packages/environments/src/node/terminals.ts#L127) |
| `read` | [Source](../../../../../packages/environments/src/node/terminals.ts#L134) |
| `observe` | [Source](../../../../../packages/environments/src/node/terminals.ts#L148) |
| `capture` | [Source](../../../../../packages/environments/src/node/terminals.ts#L184) |
| `send` | [Source](../../../../../packages/environments/src/node/terminals.ts#L189) |
| `connect` | [Source](../../../../../packages/environments/src/node/terminals.ts#L203) |
| `attach` | [Source](../../../../../packages/environments/src/node/terminals.ts#L207) |
| `close` | [Source](../../../../../packages/environments/src/node/terminals.ts#L213) |

Referenced declarations: [`AttachedShell`](terminal-connection.md#symbol-attachedshell), [`ExecutionEnv`](../execution-env.md#symbol-executionenv), [`TerminalCursor`](terminal-connection.md#symbol-terminalcursor), [`TerminalObservation`](terminal-observation.md#symbol-terminalobservation), [`TerminalReadCursor`](terminal-observation.md#symbol-terminalreadcursor), [`keys`](terminals.md#symbol-keys).

## Symbol `keys`

Kind: value.

[Source declaration](../../../../../packages/environments/src/node/terminals.ts#L25).

```ts
declare const keys: {
	Enter: string;
	"C-c": string;
	"C-d": string;
	Escape: string;
	Tab: string;
	Up: string;
	Down: string;
	Left: string;
	Right: string;
	BSpace: string;
	Home: string;
	End: string;
	Delete: string;
};
```
