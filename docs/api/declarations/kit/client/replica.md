# packages/kit/src/client/replica.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/replica.ts`](../../../../../packages/kit/src/client/replica.ts).

## Symbol `ReplicaOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/replica.ts#L9).

```ts
export interface ReplicaOptions<Value extends TSchema, Change extends TSchema> extends ReplicaSchema<Value, Change> {
	/** One private cache per authorized projection. Atomically replace the saved frame on success. */
	readonly cache?: {
		load(): unknown;
		save(frame: ObservationSnapshot<Static<Value>>): void | Promise<void>;
	};
	read(after: ObservationCursor | undefined, context: Context): Promise<unknown>;
	/** Invalidate on a host notification and after reconnecting. */
	subscribe(invalidate: () => void): () => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `cache` | [Source](../../../../../packages/kit/src/client/replica.ts#L11) |
| `read` | [Source](../../../../../packages/kit/src/client/replica.ts#L15) |
| `subscribe` | [Source](../../../../../packages/kit/src/client/replica.ts#L17) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`ObservationCursor`](../state/cursor.md#symbol-observationcursor), [`ObservationSnapshot`](../state/index.md#symbol-observationsnapshot), [`ReplicaSchema`](../state/batch.md#symbol-replicaschema).

## Symbol `replicaSource`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/replica.ts#L21).

```ts
export declare function replicaSource<Value extends TSchema, Change extends TSchema>(options: ReplicaOptions<Value, Change>): SnapshotSource<Static<Value>>;
```

Referenced declarations: [`ReplicaOptions`](replica.md#symbol-replicaoptions), [`SnapshotSource`](../state/index.md#symbol-snapshotsource).
