# packages/kit/src/state/derived.ts

[API index](../../../README.md)

Source: [`packages/kit/src/state/derived.ts`](../../../../../packages/kit/src/state/derived.ts).

## Symbol `ReadState`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/derived.ts#L37).

```ts
type ReadState = <Value>(source: ReadableState<Value>) => Value;
```

Referenced declarations: [`ReadableState`](derived.md#symbol-readablestate).

## Symbol `ReadableState`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/state/derived.ts#L5).

```ts
export interface ReadableState<T> {
	getSnapshot(): T;
	/** A live calculation can report a failure and keep following its inputs. */
	subscribe(listener: () => void, onError?: (error: unknown) => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `getSnapshot` | [Source](../../../../../packages/kit/src/state/derived.ts#L6) |
| `subscribe` | [Source](../../../../../packages/kit/src/state/derived.ts#L8) |

## Symbol `derived`

Kind: function.

[Source declaration](../../../../../packages/kit/src/state/derived.ts#L63).

```ts
export declare function derived<T>(compute: (read: ReadState) => T): ReadableState<T>;
```

Referenced declarations: [`ReadState`](derived.md#symbol-readstate), [`ReadableState`](derived.md#symbol-readablestate).

## Symbol `memoryState`

Kind: function.

[Source declaration](../../../../../packages/kit/src/state/derived.ts#L15).

```ts
export declare function memoryState<T>(initial: T, options?: {
	compare: "identity" | "value";
}): ReadableState<T> & {
	set(value: T): void;
};
```

Referenced declarations: [`ReadableState`](derived.md#symbol-readablestate).
