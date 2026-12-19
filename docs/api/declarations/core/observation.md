# packages/core/src/observation.ts

[API index](../../README.md)

Source: [`packages/core/src/observation.ts`](../../../../packages/core/src/observation.ts).

## Symbol `NativeObservation`

Kind: type.

[Source declaration](../../../../packages/core/src/observation.ts#L8).

```ts
export type NativeObservation<T> = {
	readonly value: T;
	detach(): void;
};
```

## Symbol `NativeObserver`

Kind: interface.

[Source declaration](../../../../packages/core/src/observation.ts#L4).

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
| `advance` | [Source](../../../../packages/core/src/observation.ts#L5) |
| `end` | [Source](../../../../packages/core/src/observation.ts#L6) |

Referenced declarations: [`Context`](context/index.md#symbol-context), [`NativeWatchCall`](watch.md#symbol-nativewatchcall), [`WatchEnd`](watch.md#symbol-watchend).
