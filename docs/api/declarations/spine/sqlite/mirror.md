# packages/spine/src/sqlite/mirror.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/mirror.ts`](../../../../../packages/spine/src/sqlite/mirror.ts).

## Symbol `Mirror`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/mirror.ts#L17).

```ts
export interface Mirror<T> {
	read(): Promise<ObservationSnapshot<T> | undefined>;
	/** Request a batch from the authenticated origin, with no local transaction open. */
	pull(read: (after: ObservationCursor | undefined, signal?: AbortSignal) => Promise<unknown>, signal?: AbortSignal): Promise<ObservationSnapshot<T>>;
	/** Erase the saved frame and invalidate outstanding pulls, even on an empty mirror. */
	clear(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `read` | [Source](../../../../../packages/spine/src/sqlite/mirror.ts#L18) |
| `pull` | [Source](../../../../../packages/spine/src/sqlite/mirror.ts#L20) |
| `clear` | [Source](../../../../../packages/spine/src/sqlite/mirror.ts#L25) |

Referenced declarations: [`ObservationCursor`](../state/cursor.md#symbol-observationcursor), [`ObservationSnapshot`](../state/index.md#symbol-observationsnapshot).

## Symbol `MirrorOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/mirror.ts#L9).

```ts
export interface MirrorOptions<Value extends TSchema, Change extends TSchema> extends ReplicaSchema<Value, Change> {
	/** A private, stable name per user and projection. */
	readonly name: string;
	/** Check the local grant before reading and again in the transaction that commits a pull. */
	authorize?(sql: SqliteExecutor, action: "read" | "pull" | "clear"): Promise<boolean>;
	/** Update related rows in the same transaction. Clear them when next is undefined. */
	materialize?(sql: SqliteExecutor, next: ObservationSnapshot<Static<Value>> | undefined): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/spine/src/sqlite/mirror.ts#L11) |
| `authorize` | [Source](../../../../../packages/spine/src/sqlite/mirror.ts#L13) |
| `materialize` | [Source](../../../../../packages/spine/src/sqlite/mirror.ts#L15) |

Referenced declarations: [`ObservationSnapshot`](../state/index.md#symbol-observationsnapshot), [`ReplicaSchema`](../state/batch.md#symbol-replicaschema), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `openMirror`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/mirror.ts#L29).

```ts
export declare function openMirror<Value extends TSchema, Change extends TSchema>(db: SqliteDatabase, options: MirrorOptions<Value, Change>): Promise<Mirror<Static<Value>>>;
```

Referenced declarations: [`Mirror`](mirror.md#symbol-mirror), [`MirrorOptions`](mirror.md#symbol-mirroroptions), [`SqliteDatabase`](database.md#symbol-sqlitedatabase).
