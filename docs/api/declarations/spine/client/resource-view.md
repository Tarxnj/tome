# packages/spine/src/client/resource-view.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/resource-view.ts`](../../../../../packages/spine/src/client/resource-view.ts).

## Symbol `ResourceView`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/resource-view.ts#L10).

```ts
export interface ResourceView<T> {
	readonly getSnapshot: () => ResourceViewSnapshot<T>;
	readonly subscribe: (listener: () => void) => () => void;
	/** Invalidate after a local change. Mounted readers wait for the next settled view. */
	refresh(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `getSnapshot` | [Source](../../../../../packages/spine/src/client/resource-view.ts#L11) |
| `subscribe` | [Source](../../../../../packages/spine/src/client/resource-view.ts#L12) |
| `refresh` | [Source](../../../../../packages/spine/src/client/resource-view.ts#L14) |

Referenced declarations: [`ResourceViewSnapshot`](resource-view.md#symbol-resourceviewsnapshot).

## Symbol `ResourceViewOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/resource-view.ts#L17).

```ts
export interface ResourceViewOptions {
	readonly pollIntervalMs?: number;
	/** Forward server events and reconnections. Return a function to stop listening. */
	subscribe?(invalidate: () => void): () => void;
	onListenerError?(error: unknown): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `pollIntervalMs` | [Source](../../../../../packages/spine/src/client/resource-view.ts#L18) |
| `subscribe` | [Source](../../../../../packages/spine/src/client/resource-view.ts#L20) |
| `onListenerError` | [Source](../../../../../packages/spine/src/client/resource-view.ts#L21) |

## Symbol `ResourceViewSnapshot`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/resource-view.ts#L5).

```ts
export type ResourceViewSnapshot<T> = {
	readonly status: "loading";
} | {
	readonly status: "ready";
	readonly value: T;
} | {
	readonly status: "unavailable";
};
```

## Symbol `createResourceView`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/resource-view.ts#L79).

```ts
export declare function createResourceView<T>(read: () => Promise<T>, options?: ResourceViewOptions): ResourceView<T>;
```

Referenced declarations: [`ResourceView`](resource-view.md#symbol-resourceview), [`ResourceViewOptions`](resource-view.md#symbol-resourceviewoptions).
