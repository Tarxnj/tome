# packages/kit/src/sqlite/database.ts

[API index](../../../README.md)

Source: [`packages/kit/src/sqlite/database.ts`](../../../../../packages/kit/src/sqlite/database.ts).

## Symbol `BOUND_LIMIT`

Kind: value.

[Source declaration](../../../../../packages/kit/src/sqlite/database.ts#L48).

```ts
declare const BOUND_LIMIT = "LIMIT +?";
```

## Symbol `SqliteDatabase`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/database.ts#L34).

```ts
export interface SqliteDatabase extends SqliteExecutor {
	/** The database survives closing its connection and reopening in another process. */
	readonly persistent?: boolean;
	/** This adapter refuses writes; wrappers may restrict access further but cannot widen it. */
	readonly readOnly?: boolean;
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	/** Optional deferred read-only transaction that takes a consistent snapshot without acquiring a write lock. */
	readTransaction?<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	/** Observe journaled changes, including writes from another process. End if the journal stops. */
	observeCommits?(changed: () => void, ended: (reason?: unknown) => void): () => void;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L36) |
| `readOnly` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L38) |
| `transaction` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L39) |
| `readTransaction` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L41) |
| `observeCommits` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L43) |
| `close` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L44) |

Referenced declarations: [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `SqliteExecutor`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/database.ts#L26).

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
| `exec` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L27) |
| `run` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L28) |
| `runCounted` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L29) |
| `get` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L30) |
| `all` | [Source](../../../../../packages/kit/src/sqlite/database.ts#L31) |

Referenced declarations: [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `SqliteValue`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/database.ts#L1).

```ts
export type SqliteValue = null | number | bigint | string | Uint8Array;
```

## Symbol `withSqliteBindings`

Kind: function.

[Source declaration](../../../../../packages/kit/src/sqlite/database.ts#L6).

```ts
export declare function withSqliteBindings<T>(values: readonly SqliteValue[], submit: (captured: readonly SqliteValue[]) => Promise<T>, executor?: SqliteExecutor): Promise<T>;
```

Referenced declarations: [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteValue`](database.md#symbol-sqlitevalue).
