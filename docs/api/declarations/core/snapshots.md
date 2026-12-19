# packages/core/src/snapshots.ts

[API index](../../README.md)

Source: [`packages/core/src/snapshots.ts`](../../../../packages/core/src/snapshots.ts).

## Symbol `ObservationCursor`

Kind: type.

[Source declaration](../../../../packages/core/src/snapshots.ts#L6).

```ts
export type ObservationCursor = {
	readonly source: string;
	readonly revision: number;
};
```

## Symbol `ObservationFrame`

Kind: type.

[Source declaration](../../../../packages/core/src/snapshots.ts#L10).

```ts
export type ObservationFrame<T> = {
	readonly cursor: ObservationCursor;
	readonly continuity: "initial" | "continuous" | "reset";
	readonly value: T;
};
```

Referenced declarations: [`ObservationCursor`](snapshots.md#symbol-observationcursor).

## Symbol `ObservationPosition`

Kind: type.

[Source declaration](../../../../packages/core/src/snapshots.ts#L7).

```ts
export type ObservationPosition = {
	readonly cursor: ObservationCursor;
	readonly retainedFrom: number;
};
```

Referenced declarations: [`ObservationCursor`](snapshots.md#symbol-observationcursor).

## Symbol `ObservationSnapshot`

Kind: type.

[Source declaration](../../../../packages/core/src/snapshots.ts#L8).

```ts
export type ObservationSnapshot<T> = ObservationPosition & {
	readonly value: T;
	readonly localRevision?: number;
};
```

Referenced declarations: [`ObservationPosition`](snapshots.md#symbol-observationposition).

## Symbol `SnapshotSource`

Kind: type.

[Source declaration](../../../../packages/core/src/snapshots.ts#L15).

```ts
export type SnapshotSource<T> = {
	/** Values contain only plain JSON records/arrays and primitives; absent fields may be undefined. */
	read(context: Context): Promise<ObservationSnapshot<T>>;
	subscribe?(listener: () => void): () => void;
	/** Omit for sources whose local notification is authoritative (for example memory). */
	position?(context: Context): Promise<ObservationPosition>;
};
```

Referenced declarations: [`Context`](context/index.md#symbol-context), [`ObservationPosition`](snapshots.md#symbol-observationposition), [`ObservationSnapshot`](snapshots.md#symbol-observationsnapshot).

## Symbol `SnapshotWatchOptions`

Kind: type.

[Source declaration](../../../../packages/core/src/snapshots.ts#L23).

```ts
export type SnapshotWatchOptions = {
	readonly after?: ObservationCursor;
	readonly pollIntervalMs?: number;
};
```

Referenced declarations: [`ObservationCursor`](snapshots.md#symbol-observationcursor).

## Symbol `parseObservationCursor`

Kind: function.

[Source declaration](../../../../packages/core/src/snapshots.ts#L26).

```ts
export declare function parseObservationCursor(value: unknown): ObservationCursor;
```

Referenced declarations: [`ObservationCursor`](snapshots.md#symbol-observationcursor).

## Symbol `sameObservationCursor`

Kind: function.

[Source declaration](../../../../packages/core/src/snapshots.ts#L42).

```ts
export declare function sameObservationCursor(left: ObservationCursor, right: ObservationCursor): boolean;
```

Referenced declarations: [`ObservationCursor`](snapshots.md#symbol-observationcursor).

## Symbol `watchSnapshots`

Kind: function.

[Source declaration](../../../../packages/core/src/snapshots.ts#L72).

```ts
export declare function watchSnapshots<T>(source: SnapshotSource<T>, options?: SnapshotWatchOptions, context?: Context): Promise<NativeWatchHandle<ObservationFrame<T>>>;
```

Referenced declarations: [`Context`](context/index.md#symbol-context), [`NativeWatchHandle`](watch.md#symbol-nativewatchhandle), [`ObservationFrame`](snapshots.md#symbol-observationframe), [`SnapshotSource`](snapshots.md#symbol-snapshotsource), [`SnapshotWatchOptions`](snapshots.md#symbol-snapshotwatchoptions).
