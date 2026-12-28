# packages/spine/src/sqlite/change-feed.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/change-feed.ts`](../../../../../packages/spine/src/sqlite/change-feed.ts).

## Symbol `ChangeBatch`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/change-feed.ts#L5).

```ts
export type ChangeBatch<T> = ObservationPosition & ({
	readonly kind: "snapshot";
	readonly value: T;
} | {
	readonly kind: "delta";
	readonly base: number;
	readonly changes: readonly JsonValue[];
});
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue), [`ObservationPosition`](../state/cursor.md#symbol-observationposition).

## Symbol `ChangeFeed`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/change-feed.ts#L11).

```ts
export interface ChangeFeed<T, Change> {
	/** Commit one change alongside its domain write. Use only the supplied transaction. */
	write(mutate: (sql: SqliteExecutor) => Promise<Change>): Promise<ObservationCursor>;
	/** Authorize the whole feed before reading it, including when resuming a cursor. */
	read(after?: ObservationCursor): Promise<ChangeBatch<T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `write` | [Source](../../../../../packages/spine/src/sqlite/change-feed.ts#L13) |
| `read` | [Source](../../../../../packages/spine/src/sqlite/change-feed.ts#L15) |

Referenced declarations: [`ChangeBatch`](change-feed.md#symbol-changebatch), [`ObservationCursor`](../state/cursor.md#symbol-observationcursor), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `TransactionalChangeFeed`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/change-feed.ts#L18).

```ts
export interface TransactionalChangeFeed<T, Change> extends ChangeFeed<T, Change> {
	/** Join a transaction on the same database. Propagate errors to roll back the whole write. */
	writeIn(sql: SqliteExecutor, mutate: (sql: SqliteExecutor) => Promise<Change>): Promise<ObservationCursor>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `writeIn` | [Source](../../../../../packages/spine/src/sqlite/change-feed.ts#L20) |

Referenced declarations: [`ChangeFeed`](change-feed.md#symbol-changefeed), [`ObservationCursor`](../state/cursor.md#symbol-observationcursor), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `openChangeFeed`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/change-feed.ts#L28).

```ts
export declare function openChangeFeed<T, Change>(db: SqliteDatabase, options: {
	readonly name: string;
	readonly retain?: number;
	readonly snapshot: (sql: SqliteExecutor) => Promise<T>;
	/** Check the origin grant before the projection or any delta is read and before each domain write. */
	authorize?(sql: SqliteExecutor, action: "read" | "write"): Promise<boolean>;
}): Promise<TransactionalChangeFeed<T, Change>>;
```

Referenced declarations: [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`TransactionalChangeFeed`](change-feed.md#symbol-transactionalchangefeed).
