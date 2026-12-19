# packages/core/src/host.ts

[API index](../../README.md)

Source: [`packages/core/src/host.ts`](../../../../packages/core/src/host.ts).

## Symbol `AsyncScope`

Kind: interface.

[Source declaration](../../../../packages/core/src/host.ts#L1).

```ts
export interface AsyncScope<T> {
	getStore(): T | undefined;
	run<R>(value: T, callback: () => R): R;
	exit<R>(callback: () => R): R;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `getStore` | [Source](../../../../packages/core/src/host.ts#L2) |
| `run` | [Source](../../../../packages/core/src/host.ts#L3) |
| `exit` | [Source](../../../../packages/core/src/host.ts#L4) |

## Symbol `createAsyncScope`

Kind: function.

[Source declaration](../../../../packages/core/src/host.ts#L10).

```ts
export declare function createAsyncScope<T>(): AsyncScope<T>;
```

Referenced declarations: [`AsyncScope`](host.md#symbol-asyncscope).

## Symbol `delay`

Kind: function.

[Source declaration](../../../../packages/core/src/host.ts#L77).

```ts
export declare function delay(ms: number, _value?: undefined, options?: {
	readonly signal?: AbortSignal;
	readonly ref?: boolean;
}): Promise<void>;
```

## Symbol `raceWithAbort`

Kind: function.

[Source declaration](../../../../packages/core/src/host.ts#L120).

```ts
export declare function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T>;
```

## Symbol `randomUUID`

Kind: value.

[Source declaration](../../../../packages/core/src/host.ts#L23).

```ts
declare const randomUUID: () => string;
```

## Symbol `runCleanup`

Kind: function.

[Source declaration](../../../../packages/core/src/host.ts#L103).

```ts
export declare function runCleanup<C, T>(infrastructure: AbortSignal, context: (signal: AbortSignal) => C, body: (scope: C) => Promise<T>): Promise<T>;
```

## Symbol `scheduleDeadline`

Kind: function.

[Source declaration](../../../../packages/core/src/host.ts#L26).

```ts
export declare function scheduleDeadline(at: number, callback: () => void, options?: {
	readonly now?: () => number;
	readonly ref?: boolean;
}): () => void;
```

## Symbol `watchActivityDeadlines`

Kind: function.

[Source declaration](../../../../packages/core/src/host.ts#L50).

```ts
export declare function watchActivityDeadlines(controller: AbortController, name: string, timeoutMs: number, heartbeatMs?: number): {
	heartbeat: () => void;
	close(): void;
};
```
