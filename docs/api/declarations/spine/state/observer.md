# packages/spine/src/state/observer.ts

[API index](../../../README.md)

Source: [`packages/spine/src/state/observer.ts`](../../../../../packages/spine/src/state/observer.ts).

## Symbol `Listener`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/observer.ts#L42).

```ts
type Listener<Args extends unknown[]> = (...args: Args) => void;
```

## Symbol `ListenerSet`

Kind: class.

[Source declaration](../../../../../packages/spine/src/state/observer.ts#L55).

```ts
export declare class ListenerSet<Args extends unknown[] = []> {
	get size(): number;
	/** Repeated subscriptions share the original handle. Its onEmpty runs if it removes the last listener. */
	subscribe(listener: Listener<Args>, onEmpty?: () => void): () => boolean;
	/** Stable until a subscription changes. Callers own delivery order and error handling. */
	snapshot(): readonly Listener<Args>[];
	clear(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `size` | [Source](../../../../../packages/spine/src/state/observer.ts#L59) |
| `subscribe` | [Source](../../../../../packages/spine/src/state/observer.ts#L64) |
| `snapshot` | [Source](../../../../../packages/spine/src/state/observer.ts#L80) |
| `clear` | [Source](../../../../../packages/spine/src/state/observer.ts#L85) |

Referenced declarations: [`Listener`](observer.md#symbol-listener).

## Symbol `NativeObservation`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/observer.ts#L8).

```ts
export type NativeObservation<T> = {
	readonly value: T;
	detach(): void;
};
```

## Symbol `NativeObserver`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/state/observer.ts#L4).

```ts
export interface NativeObserver<T> {
	advance(call: NativeWatchCall<T>, context: Context): void;
	end(end: WatchEnd): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `advance` | [Source](../../../../../packages/spine/src/state/observer.ts#L5) |
| `end` | [Source](../../../../../packages/spine/src/state/observer.ts#L6) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`NativeWatchCall`](watch.md#symbol-nativewatchcall), [`WatchEnd`](watch.md#symbol-watchend).

## Symbol `closeOnce`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/observer.ts#L13).

```ts
export declare function closeOnce<Args extends unknown[]>(cleanup: (...args: Args) => void | Promise<void>): (...args: Args) => Promise<void>;
```

## Symbol `detachOnce`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/observer.ts#L31).

```ts
export declare function detachOnce(cleanup: () => void): () => boolean;
```
