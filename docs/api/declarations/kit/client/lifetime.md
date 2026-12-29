# packages/kit/src/client/lifetime.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/lifetime.ts`](../../../../../packages/kit/src/client/lifetime.ts).

## Symbol `HeldValue`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/lifetime.ts#L7).

```ts
export interface HeldValue<T> {
	readonly value: T;
	release(): void | Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `value` | [Source](../../../../../packages/kit/src/client/lifetime.ts#L8) |
| `release` | [Source](../../../../../packages/kit/src/client/lifetime.ts#L9) |

## Symbol `LifetimeOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/lifetime.ts#L12).

```ts
export interface LifetimeOptions {
	onError?(error: unknown): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onError` | [Source](../../../../../packages/kit/src/client/lifetime.ts#L13) |

## Symbol `createHeldView`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/lifetime.ts#L77).

```ts
export declare function createHeldView<T>(acquire: (signal: AbortSignal) => HeldValue<T> | Promise<HeldValue<T>>, options?: LifetimeOptions): ResourceView<T>;
```

Referenced declarations: [`HeldValue`](lifetime.md#symbol-heldvalue), [`LifetimeOptions`](lifetime.md#symbol-lifetimeoptions), [`ResourceView`](resource-view.md#symbol-resourceview).

## Symbol `createWatchView`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/lifetime.ts#L95).

```ts
export declare function createWatchView<T>(source: NativeWatchable<T>, context?: Context, options?: LifetimeOptions): ResourceView<T>;
```

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`LifetimeOptions`](lifetime.md#symbol-lifetimeoptions), [`NativeWatchable`](../state/watch.md#symbol-nativewatchable), [`ResourceView`](resource-view.md#symbol-resourceview).

## Symbol `grantedView`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/lifetime.ts#L156).

```ts
export declare function grantedView<T>(grant: ReadableState<boolean>, view: ResourceView<T>): ResourceView<T>;
```

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate), [`ResourceView`](resource-view.md#symbol-resourceview).
