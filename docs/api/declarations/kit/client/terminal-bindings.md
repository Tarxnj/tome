# packages/kit/src/client/terminal-bindings.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/terminal-bindings.ts`](../../../../../packages/kit/src/client/terminal-bindings.ts).

## Symbol `TerminalDraft`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/terminal-bindings.ts#L155).

```ts
export declare class TerminalDraft<T> implements ReadableState<TerminalDraftSnapshot<T>> {
	constructor(source: ReadableState<T>, write: (value: T, signal: AbortSignal) => Promise<void>, options?: {
		signal?: AbortSignal;
	});
	getSnapshot(): TerminalDraftSnapshot<T>;
	subscribe(listener: () => void): () => void;
	/** Resolve the writer only after its source has the canonical server value. Never replay a write on reconnect. */
	change(value: T, signal?: AbortSignal): Promise<void>;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L167) |
| `getSnapshot` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L186) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L199) |
| `change` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L210) |
| `close` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L231) |

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate), [`TerminalDraftSnapshot`](terminal-bindings.md#symbol-terminaldraftsnapshot).

## Symbol `TerminalDraftSnapshot`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-bindings.ts#L142).

```ts
export type TerminalDraftSnapshot<T> = {
	readonly status: "ready" | "saving";
	readonly value: T;
} | {
	readonly status: "failed";
	readonly value: T;
	readonly error: unknown;
};
```

## Symbol `TerminalEditPending`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/terminal-bindings.ts#L147).

```ts
export declare class TerminalEditPending extends Error {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L148) |

## Symbol `TerminalRead`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/terminal-bindings.ts#L7).

```ts
export type TerminalRead = <T>(source: ReadableState<T>) => T;
```

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `TerminalScope`

Kind: class.

[Source declaration](../../../../../packages/kit/src/client/terminal-bindings.ts#L34).

```ts
export declare class TerminalScope {
	constructor(options?: {
		signal?: AbortSignal;
	});
	get signal(): AbortSignal;
	/** Register an idempotent disposer. A late registration is disposed immediately. */
	own(cleanup: () => void): () => void;
	/** Follow an event, registry or transport using its existing subscribe/unsubscribe API. */
	listen(subscribe: (invalidate: () => void) => () => void): () => void;
	/** Subscribe before reading. Repeated reads share one watch until the scope closes. */
	read<T>(source: ReadableState<T>): T;
	subscribe(listener: () => void): () => void;
	draft<T>(source: ReadableState<T>, write: (value: T, signal: AbortSignal) => Promise<void>): TerminalDraft<T>;
	bind(render: (read: TerminalRead, size: TerminalSize) => TerminalScreen, submit: TerminalApplication["submit"]): TerminalApplication & {
		close(): void;
	};
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L40) |
| `signal` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L50) |
| `own` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L55) |
| `listen` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L69) |
| `read` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L75) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L90) |
| `draft` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L99) |
| `bind` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L107) |
| `close` | [Source](../../../../../packages/kit/src/client/terminal-bindings.ts#L125) |

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate), [`TerminalApplication`](terminal-runner.md#symbol-terminalapplication), [`TerminalDraft`](terminal-bindings.md#symbol-terminaldraft), [`TerminalRead`](terminal-bindings.md#symbol-terminalread), [`TerminalScreen`](terminal-runner.md#symbol-terminalscreen), [`TerminalSize`](terminal-runner.md#symbol-terminalsize).
