# packages/environments/src/node/terminals.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/terminals.ts`](../../../../../packages/environments/src/node/terminals.ts).

## Symbol `TerminalSessions`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/terminals.ts#L43).

```ts
export declare class TerminalSessions {
	constructor(options: {
		scope: string;
		cwd: string;
		directory?: string;
		env?: Record<string, string | undefined>;
		remote?: ExecutionEnv;
		/** Keep an existing remote tmux server even if a native worker is available. */
		tmux?: boolean;
	});
	/** Resolve the owner before offering a byte stream or a tmux attachment. */
	backend(): Promise<"service" | "tmux" | "worker">;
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
	/** Attach to an existing remote tmux session without creating a shell. */
	remoteAttachment(name: string): {
		tmuxSession: string;
		attachOnly: string;
	};
	attach(name: string): string[];
	/** Pin a native worker close to an observed instance when revoking an attachment. */
	close(name: string, instance?: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/environments/src/node/terminals.ts#L52) |
| `backend` | [Source](../../../../../packages/environments/src/node/terminals.ts#L84) |
| `list` | [Source](../../../../../packages/environments/src/node/terminals.ts#L124) |
| `open` | [Source](../../../../../packages/environments/src/node/terminals.ts#L149) |
| `read` | [Source](../../../../../packages/environments/src/node/terminals.ts#L158) |
| `observe` | [Source](../../../../../packages/environments/src/node/terminals.ts#L173) |
| `capture` | [Source](../../../../../packages/environments/src/node/terminals.ts#L210) |
| `send` | [Source](../../../../../packages/environments/src/node/terminals.ts#L216) |
| `connect` | [Source](../../../../../packages/environments/src/node/terminals.ts#L231) |
| `remoteAttachment` | [Source](../../../../../packages/environments/src/node/terminals.ts#L237) |
| `attach` | [Source](../../../../../packages/environments/src/node/terminals.ts#L241) |
| `close` | [Source](../../../../../packages/environments/src/node/terminals.ts#L248) |

Referenced declarations: [`AttachedShell`](terminal-connection.md#symbol-attachedshell), [`ExecutionEnv`](../execution-env.md#symbol-executionenv), [`TerminalCursor`](terminal-connection.md#symbol-terminalcursor), [`TerminalObservation`](terminal-observation.md#symbol-terminalobservation), [`TerminalReadCursor`](terminal-observation.md#symbol-terminalreadcursor), [`keys`](terminals.md#symbol-keys).

## Symbol `keys`

Kind: value.

[Source declaration](../../../../../packages/environments/src/node/terminals.ts#L26).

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
