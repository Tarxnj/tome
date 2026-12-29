# packages/kit/src/state/watch.ts

[API index](../../../README.md)

Source: [`packages/kit/src/state/watch.ts`](../../../../../packages/kit/src/state/watch.ts).

## Symbol `FailureCall`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L14).

```ts
type FailureCall = {
	readonly kind: "failed";
	readonly error: unknown;
};
```

## Symbol `NativeWatch`

Kind: class.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L42).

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
	/** Finish accepted updates. Set waitForStart only when the consumer will start or stop the watch. */
	endAfterDelivery({ waitForStart }?: {
		waitForStart?: boolean | undefined;
	}): void;
	advance(value: Value, context: Context): void;
	fail(error: unknown, context: Context): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/state/watch.ts#L59) |
| `value` | [Source](../../../../../packages/kit/src/state/watch.ts#L72) |
| `closed` | [Source](../../../../../packages/kit/src/state/watch.ts#L75) |
| `start` | [Source](../../../../../packages/kit/src/state/watch.ts#L78) |
| `stop` | [Source](../../../../../packages/kit/src/state/watch.ts#L86) |
| `abort` | [Source](../../../../../packages/kit/src/state/watch.ts#L90) |
| `observeAbort` | [Source](../../../../../packages/kit/src/state/watch.ts#L93) |
| `end` | [Source](../../../../../packages/kit/src/state/watch.ts#L101) |
| `endAfterDelivery` | [Source](../../../../../packages/kit/src/state/watch.ts#L105) |
| `advance` | [Source](../../../../../packages/kit/src/state/watch.ts#L110) |
| `fail` | [Source](../../../../../packages/kit/src/state/watch.ts#L129) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`NativeWatchCall`](watch.md#symbol-nativewatchcall), [`NativeWatchHandle`](watch.md#symbol-nativewatchhandle), [`WatchEnd`](watch.md#symbol-watchend), [`WatchListener`](watch.md#symbol-watchlistener).

## Symbol `NativeWatchCall`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L16).

```ts
export type NativeWatchCall<Value> = ValueCall<Value> | FailureCall;
```

Referenced declarations: [`FailureCall`](watch.md#symbol-failurecall), [`ValueCall`](watch.md#symbol-valuecall).

## Symbol `NativeWatchHandle`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L23).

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
| `value` | [Source](../../../../../packages/kit/src/state/watch.ts#L24) |
| `closed` | [Source](../../../../../packages/kit/src/state/watch.ts#L25) |
| `start` | [Source](../../../../../packages/kit/src/state/watch.ts#L26) |
| `stop` | [Source](../../../../../packages/kit/src/state/watch.ts#L27) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`NativeWatchCall`](watch.md#symbol-nativewatchcall), [`WatchEnd`](watch.md#symbol-watchend).

## Symbol `NativeWatchable`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L19).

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
| `value` | [Source](../../../../../packages/kit/src/state/watch.ts#L20) |
| `watch` | [Source](../../../../../packages/kit/src/state/watch.ts#L21) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`NativeWatchHandle`](watch.md#symbol-nativewatchhandle).

## Symbol `ValueCall`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L15).

```ts
type ValueCall<Value> = {
	readonly kind: "value";
	readonly value: Value;
};
```

## Symbol `WatchEnd`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L4).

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

[Source declaration](../../../../../packages/kit/src/state/watch.ts#L17).

```ts
type WatchListener<Call> = (call: Call, context: Context) => Promise<void>;
```

Referenced declarations: [`Context`](../context/index.md#symbol-context).
