# packages/core/src/watch.ts

[API index](../../README.md)

Source: [`packages/core/src/watch.ts`](../../../../packages/core/src/watch.ts).

## Symbol `FailureCall`

Kind: type.

[Source declaration](../../../../packages/core/src/watch.ts#L12).

```ts
type FailureCall = {
	readonly kind: "failed";
	readonly error: unknown;
};
```

## Symbol `NativeWatch`

Kind: class.

[Source declaration](../../../../packages/core/src/watch.ts#L37).

```ts
export declare class NativeWatch<Value> implements NativeWatchHandle<Value> {
	constructor(value: Value, detach: () => void, report: (error: unknown) => void, replace?: () => Value, latest?: boolean);
	get value(): Value;
	get closed(): Promise<WatchEnd>;
	start(listener: WatchListener<NativeWatchCall<Value>>): void;
	stop(): Promise<WatchEnd>;
	abort(): void;
	observeAbort(signal: AbortSignal): void;
	end(end: WatchEnd): void;
	endAfterDelivery(): void;
	advance(value: Value, context: Context): void;
	fail(error: unknown, context: Context): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/core/src/watch.ts#L56) |
| `value` | [Source](../../../../packages/core/src/watch.ts#L69) |
| `closed` | [Source](../../../../packages/core/src/watch.ts#L72) |
| `start` | [Source](../../../../packages/core/src/watch.ts#L75) |
| `stop` | [Source](../../../../packages/core/src/watch.ts#L82) |
| `abort` | [Source](../../../../packages/core/src/watch.ts#L86) |
| `observeAbort` | [Source](../../../../packages/core/src/watch.ts#L89) |
| `end` | [Source](../../../../packages/core/src/watch.ts#L97) |
| `endAfterDelivery` | [Source](../../../../packages/core/src/watch.ts#L100) |
| `advance` | [Source](../../../../packages/core/src/watch.ts#L105) |
| `fail` | [Source](../../../../packages/core/src/watch.ts#L117) |

Referenced declarations: [`Context`](context/index.md#symbol-context), [`NativeWatchCall`](watch.md#symbol-nativewatchcall), [`NativeWatchHandle`](watch.md#symbol-nativewatchhandle), [`WatchEnd`](watch.md#symbol-watchend), [`WatchListener`](watch.md#symbol-watchlistener).

## Symbol `NativeWatchCall`

Kind: type.

[Source declaration](../../../../packages/core/src/watch.ts#L14).

```ts
export type NativeWatchCall<Value> = ValueCall<Value> | FailureCall;
```

Referenced declarations: [`FailureCall`](watch.md#symbol-failurecall), [`ValueCall`](watch.md#symbol-valuecall).

## Symbol `NativeWatchHandle`

Kind: interface.

[Source declaration](../../../../packages/core/src/watch.ts#L21).

```ts
export interface NativeWatchHandle<Value> {
	readonly value: Value;
	readonly closed: Promise<WatchEnd>;
	start(listener: (call: NativeWatchCall<Value>, context: Context) => Promise<void>): void;
	stop(): Promise<WatchEnd>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `value` | [Source](../../../../packages/core/src/watch.ts#L22) |
| `closed` | [Source](../../../../packages/core/src/watch.ts#L23) |
| `start` | [Source](../../../../packages/core/src/watch.ts#L24) |
| `stop` | [Source](../../../../packages/core/src/watch.ts#L25) |

Referenced declarations: [`Context`](context/index.md#symbol-context), [`NativeWatchCall`](watch.md#symbol-nativewatchcall), [`WatchEnd`](watch.md#symbol-watchend).

## Symbol `NativeWatchable`

Kind: interface.

[Source declaration](../../../../packages/core/src/watch.ts#L17).

```ts
export interface NativeWatchable<Value> {
	readonly value: Value;
	watch(context: Context): Promise<NativeWatchHandle<Value>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `value` | [Source](../../../../packages/core/src/watch.ts#L18) |
| `watch` | [Source](../../../../packages/core/src/watch.ts#L19) |

Referenced declarations: [`Context`](context/index.md#symbol-context), [`NativeWatchHandle`](watch.md#symbol-nativewatchhandle).

## Symbol `ValueCall`

Kind: type.

[Source declaration](../../../../packages/core/src/watch.ts#L13).

```ts
type ValueCall<Value> = {
	readonly kind: "value";
	readonly value: Value;
};
```

## Symbol `WatchEnd`

Kind: type.

[Source declaration](../../../../packages/core/src/watch.ts#L5).

```ts
export type WatchEnd = {
	readonly kind: "stopped" | "aborted" | "ended";
} | {
	readonly kind: "listener_error";
	readonly error: Error;
} | {
	readonly kind: "failed";
	readonly error: unknown;
};
```

## Symbol `WatchListener`

Kind: type.

[Source declaration](../../../../packages/core/src/watch.ts#L15).

```ts
type WatchListener<Call> = (call: Call, context: Context) => Promise<void>;
```

Referenced declarations: [`Context`](context/index.md#symbol-context).
