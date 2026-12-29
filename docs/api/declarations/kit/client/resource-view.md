# packages/kit/src/client/resource-view.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/resource-view.ts`](../../../../../packages/kit/src/client/resource-view.ts).

## Symbol `ResourceView`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/resource-view.ts#L13).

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
| `getSnapshot` | [Source](../../../../../packages/kit/src/client/resource-view.ts#L14) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/resource-view.ts#L15) |
| `refresh` | [Source](../../../../../packages/kit/src/client/resource-view.ts#L17) |

Referenced declarations: [`ResourceViewSnapshot`](resource-view.md#symbol-resourceviewsnapshot).

## Symbol `ResourceViewOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/resource-view.ts#L20).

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
| `pollIntervalMs` | [Source](../../../../../packages/kit/src/client/resource-view.ts#L21) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/resource-view.ts#L23) |
| `onListenerError` | [Source](../../../../../packages/kit/src/client/resource-view.ts#L24) |

## Symbol `ResourceViewSnapshot`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/resource-view.ts#L8).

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

[Source declaration](../../../../../packages/kit/src/client/resource-view.ts#L82).

```ts
export declare function createResourceView<T>(read: () => Promise<T>, options?: ResourceViewOptions): ResourceView<T>;
```

Referenced declarations: [`ResourceView`](resource-view.md#symbol-resourceview), [`ResourceViewOptions`](resource-view.md#symbol-resourceviewoptions).

## Symbol `createSnapshotView`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/resource-view.ts#L128).

```ts
export declare function createSnapshotView<T>(source: SnapshotSource<T>, options?: ResourceViewOptions): ResourceView<T>;
```

Referenced declarations: [`ResourceView`](resource-view.md#symbol-resourceview), [`ResourceViewOptions`](resource-view.md#symbol-resourceviewoptions), [`SnapshotSource`](../state/index.md#symbol-snapshotsource).
