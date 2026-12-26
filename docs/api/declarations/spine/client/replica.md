# packages/spine/src/client/replica.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/replica.ts`](../../../../../packages/spine/src/client/replica.ts).

## Symbol `ReplicaOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/client/replica.ts#L9).

```ts
export interface ReplicaOptions<Value extends TSchema, Change extends TSchema> {
	readonly value: Value;
	readonly change: Change;
	/** One private cache per authorized projection. Atomically replace the saved frame on success. */
	readonly cache?: {
		load(): unknown;
		save(frame: ObservationSnapshot<Static<Value>>): void | Promise<void>;
	};
	read(after: ObservationCursor | undefined, context: Context): Promise<unknown>;
	/** Return a new value without changing the previous one. */
	apply(previous: Static<Value>, change: Static<Change>): Static<Value>;
	/** Invalidate on a host notification and after reconnecting. */
	subscribe(invalidate: () => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `value` | [Source](../../../../../packages/spine/src/client/replica.ts#L10) |
| `change` | [Source](../../../../../packages/spine/src/client/replica.ts#L11) |
| `cache` | [Source](../../../../../packages/spine/src/client/replica.ts#L13) |
| `read` | [Source](../../../../../packages/spine/src/client/replica.ts#L17) |
| `apply` | [Source](../../../../../packages/spine/src/client/replica.ts#L19) |
| `subscribe` | [Source](../../../../../packages/spine/src/client/replica.ts#L21) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`ObservationCursor`](../state/cursor.md#symbol-observationcursor), [`ObservationSnapshot`](../state/index.md#symbol-observationsnapshot).

## Symbol `replicaSource`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/replica.ts#L47).

```ts
export declare function replicaSource<Value extends TSchema, Change extends TSchema>(options: ReplicaOptions<Value, Change>): SnapshotSource<Static<Value>>;
```

Referenced declarations: [`ReplicaOptions`](replica.md#symbol-replicaoptions), [`SnapshotSource`](../state/index.md#symbol-snapshotsource).
