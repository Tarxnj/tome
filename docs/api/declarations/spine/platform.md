# packages/spine/src/platform.ts

[API index](../../README.md)

Source: [`packages/spine/src/platform.ts`](../../../../packages/spine/src/platform.ts).

## Symbol `AsyncScope`

Kind: interface.

[Source declaration](../../../../packages/spine/src/platform.ts#L1).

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
| `getStore` | [Source](../../../../packages/spine/src/platform.ts#L2) |
| `run` | [Source](../../../../packages/spine/src/platform.ts#L3) |
| `exit` | [Source](../../../../packages/spine/src/platform.ts#L4) |

## Symbol `createAsyncScope`

Kind: function.

[Source declaration](../../../../packages/spine/src/platform.ts#L10).

```ts
export declare function createAsyncScope<T>(): AsyncScope<T>;
```

Referenced declarations: [`AsyncScope`](platform.md#symbol-asyncscope).

## Symbol `delay`

Kind: function.

[Source declaration](../../../../packages/spine/src/platform.ts#L61).

```ts
export declare function delay(ms: number, _value?: undefined, options?: {
	readonly signal?: AbortSignal;
	readonly ref?: boolean;
}): Promise<void>;
```

## Symbol `isTimerInterval`

Kind: function.

[Source declaration](../../../../packages/spine/src/platform.ts#L28).

```ts
export declare function isTimerInterval(ms: number): boolean;
```

## Symbol `raceWithAbort`

Kind: function.

[Source declaration](../../../../packages/spine/src/platform.ts#L104).

```ts
export declare function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T>;
```

## Symbol `randomUUID`

Kind: value.

[Source declaration](../../../../packages/spine/src/platform.ts#L23).

```ts
declare const randomUUID: () => string;
```

## Symbol `runCleanup`

Kind: function.

[Source declaration](../../../../packages/spine/src/platform.ts#L87).

```ts
export declare function runCleanup<C, T>(infrastructure: AbortSignal, context: (signal: AbortSignal) => C, body: (scope: C) => Promise<T>): Promise<T>;
```

## Symbol `scheduleDeadline`

Kind: function.

[Source declaration](../../../../packages/spine/src/platform.ts#L33).

```ts
export declare function scheduleDeadline(at: number, callback: () => void, options?: {
	readonly now?: () => number;
	readonly ref?: boolean;
}): () => void;
```
