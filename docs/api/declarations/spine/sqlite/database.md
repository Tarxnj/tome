# packages/spine/src/sqlite/database.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/database.ts`](../../../../../packages/spine/src/sqlite/database.ts).

## Symbol `BOUND_LIMIT`

Kind: value.

[Source declaration](../../../../../packages/spine/src/sqlite/database.ts#L23).

```ts
declare const BOUND_LIMIT = "LIMIT +?";
```

## Symbol `SqliteDatabase`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/database.ts#L11).

```ts
export interface SqliteDatabase extends SqliteExecutor {
	/** The database survives closing its connection and reopening in another process. */
	readonly persistent?: boolean;
	/** This adapter refuses writes; wrappers may restrict access further but cannot widen it. */
	readonly readOnly?: boolean;
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	/** Optional deferred read-only transaction that takes a consistent snapshot without acquiring a write lock. */
	readTransaction?<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L13) |
| `readOnly` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L15) |
| `transaction` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L16) |
| `readTransaction` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L18) |
| `close` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L19) |

Referenced declarations: [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `SqliteExecutor`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/database.ts#L3).

```ts
export interface SqliteExecutor {
	exec(sql: string): Promise<void>;
	run(sql: string, ...params: SqliteValue[]): Promise<void>;
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number>;
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined>;
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `exec` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L4) |
| `run` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L5) |
| `runCounted` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L6) |
| `get` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L7) |
| `all` | [Source](../../../../../packages/spine/src/sqlite/database.ts#L8) |

Referenced declarations: [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `SqliteValue`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/database.ts#L1).

```ts
export type SqliteValue = null | number | bigint | string | Uint8Array;
```
