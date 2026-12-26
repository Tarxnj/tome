# packages/spine/src/state/cursor.ts

[API index](../../../README.md)

Source: [`packages/spine/src/state/cursor.ts`](../../../../../packages/spine/src/state/cursor.ts).

## Symbol `ObservationCursor`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/cursor.ts#L2).

```ts
export type ObservationCursor = {
	readonly source: string;
	readonly revision: number;
};
```

## Symbol `ObservationPosition`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/cursor.ts#L3).

```ts
export type ObservationPosition = {
	readonly cursor: ObservationCursor;
	readonly retainedFrom: number;
};
```

Referenced declarations: [`ObservationCursor`](cursor.md#symbol-observationcursor).

## Symbol `parseObservationCursor`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/cursor.ts#L6).

```ts
export declare function parseObservationCursor(value: unknown): ObservationCursor;
```

Referenced declarations: [`ObservationCursor`](cursor.md#symbol-observationcursor).

## Symbol `sameObservationCursor`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/cursor.ts#L22).

```ts
export declare function sameObservationCursor(left: ObservationCursor, right: ObservationCursor): boolean;
```

Referenced declarations: [`ObservationCursor`](cursor.md#symbol-observationcursor).
