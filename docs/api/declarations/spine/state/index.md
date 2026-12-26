# packages/spine/src/state/index.ts

[API index](../../../README.md)

Source: [`packages/spine/src/state/index.ts`](../../../../../packages/spine/src/state/index.ts).

## Symbol `ObservationFrame`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L16).

```ts
export type ObservationFrame<T> = {
	readonly cursor: ObservationCursor;
	readonly continuity: "initial" | "continuous" | "reset";
	readonly value: T;
};
```

Referenced declarations: [`ObservationCursor`](cursor.md#symbol-observationcursor).

## Symbol `ObservationSnapshot`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L14).

```ts
export type ObservationSnapshot<T> = ObservationPosition & {
	readonly value: T;
	readonly localRevision?: number;
};
```

Referenced declarations: [`ObservationPosition`](cursor.md#symbol-observationposition).

## Symbol `ReactiveState`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L137).

```ts
export interface ReactiveState<T> {
	readonly getSnapshot: () => ObservationFrame<T>;
	readonly subscribe: (listener: () => void) => () => void;
	readonly closed: Promise<WatchEnd>;
	close(): Promise<WatchEnd>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `getSnapshot` | [Source](../../../../../packages/spine/src/state/index.ts#L138) |
| `subscribe` | [Source](../../../../../packages/spine/src/state/index.ts#L139) |
| `closed` | [Source](../../../../../packages/spine/src/state/index.ts#L140) |
| `close` | [Source](../../../../../packages/spine/src/state/index.ts#L141) |

Referenced declarations: [`ObservationFrame`](index.md#symbol-observationframe), [`WatchEnd`](watch.md#symbol-watchend).

## Symbol `SnapshotSource`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L21).

```ts
export type SnapshotSource<T> = {
	/** Values contain only plain JSON records/arrays and primitives; absent fields may be undefined. */
	read(context: Context): Promise<ObservationSnapshot<T>>;
	subscribe?(listener: () => void): () => void;
	/** Omit for sources whose local notification is authoritative (for example memory). */
	position?(context: Context): Promise<ObservationPosition>;
};
```

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`ObservationPosition`](cursor.md#symbol-observationposition), [`ObservationSnapshot`](index.md#symbol-observationsnapshot).

## Symbol `SnapshotWatchOptions`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L29).

```ts
export type SnapshotWatchOptions = {
	readonly after?: ObservationCursor;
	readonly pollIntervalMs?: number;
};
```

Referenced declarations: [`ObservationCursor`](cursor.md#symbol-observationcursor).

## Symbol `openState`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L145).

```ts
export declare function openState<T>(source: SnapshotSource<T>, options?: SnapshotWatchOptions & {
	readonly onListenerError?: (error: unknown) => void;
}, context?: Context): Promise<ReactiveState<T>>;
```

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`ReactiveState`](index.md#symbol-reactivestate), [`SnapshotSource`](index.md#symbol-snapshotsource), [`SnapshotWatchOptions`](index.md#symbol-snapshotwatchoptions).

## Symbol `watchSnapshots`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/index.ts#L44).

```ts
export declare function watchSnapshots<T>(source: SnapshotSource<T>, options?: SnapshotWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<T>>>;
```

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`NativeWatchHandle`](watch.md#symbol-nativewatchhandle), [`ObservationFrame`](index.md#symbol-observationframe), [`SnapshotSource`](index.md#symbol-snapshotsource), [`SnapshotWatchOptions`](index.md#symbol-snapshotwatchoptions).
