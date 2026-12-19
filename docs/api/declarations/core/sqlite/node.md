# packages/core/src/sqlite/node.ts

[API index](../../../README.md)

Source: [`packages/core/src/sqlite/node.ts`](../../../../../packages/core/src/sqlite/node.ts).

## Symbol `NodeSqliteDatabase`

Kind: class.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L162).

```ts
export declare class NodeSqliteDatabase extends Statements implements SqliteDatabase {
	readonly persistent: boolean;
	constructor(database: DatabaseSync, mode?: NodeSqliteMode, writeLockKey?: string, busyBudgetMs?: number, groupCommit?: boolean | SqliteGroupCommitOptions);
	get readOnly(): boolean;
	get groupCommitStats(): {
		readonly batches: number;
		readonly transactions: number;
	};
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	readTransaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	close(): Promise<void>;
	protected runOperation<T>(operation: () => T): Promise<T>;
	protected runWriteOperation<T>(operation: () => T): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../../packages/core/src/sqlite/node.ts#L163) |
| `constructor` | [Source](../../../../../packages/core/src/sqlite/node.ts#L180) |
| `readOnly` | [Source](../../../../../packages/core/src/sqlite/node.ts#L208) |
| `groupCommitStats` | [Source](../../../../../packages/core/src/sqlite/node.ts#L211) |
| `transaction` | [Source](../../../../../packages/core/src/sqlite/node.ts#L288) |
| `readTransaction` | [Source](../../../../../packages/core/src/sqlite/node.ts#L313) |
| `close` | [Source](../../../../../packages/core/src/sqlite/node.ts#L350) |
| `runOperation` | [Source](../../../../../packages/core/src/sqlite/node.ts#L391) |
| `runWriteOperation` | [Source](../../../../../packages/core/src/sqlite/node.ts#L394) |

Referenced declarations: [`NodeSqliteMode`](node.md#symbol-nodesqlitemode), [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteGroupCommitOptions`](node.md#symbol-sqlitegroupcommitoptions), [`Statements`](node.md#symbol-statements).

## Symbol `NodeSqliteDatabaseOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L73).

```ts
export type NodeSqliteDatabaseOptions = {
	readonly mode?: NodeSqliteMode;
	readonly readOnly?: boolean;
	readonly walAutoCheckpointPages?: number;
	readonly busyTimeoutMs?: number;
	readonly synchronous?: "NORMAL" | "FULL";
	/** Batch concurrent write transactions into a single SQLite COMMIT using SAVEPOINT isolation. */
	readonly groupCommit?: boolean | SqliteGroupCommitOptions;
};
```

Referenced declarations: [`NodeSqliteMode`](node.md#symbol-nodesqlitemode), [`SqliteGroupCommitOptions`](node.md#symbol-sqlitegroupcommitoptions).

## Symbol `NodeSqliteMode`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L68).

```ts
export type NodeSqliteMode = "read-write" | "read-only";
```

## Symbol `SqliteBackupOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L455).

```ts
export type SqliteBackupOptions = {
	/** Overwrite `destinationPath` if it already exists. Defaults to `false`. */
	readonly overwrite?: boolean;
	/** Run `PRAGMA integrity_check` on the snapshot before committing it into place. Defaults to `true`. */
	readonly verifyIntegrity?: boolean;
	/** Busy timeout in ms when opening a source path. Defaults to `5000`. */
	readonly busyTimeoutMs?: number;
};
```

## Symbol `SqliteBackupResult`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L464).

```ts
export type SqliteBackupResult = {
	readonly path: string;
	readonly bytes: number;
	/** True only when the snapshot passed the requested integrity check. */
	readonly integrityOk: boolean;
	readonly createdAt: number;
};
```

## Symbol `SqliteGroupCommitOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L69).

```ts
export type SqliteGroupCommitOptions = {
	readonly maxBatchSize?: number;
	readonly maxDelayMs?: number;
};
```

## Symbol `Statements`

Kind: class.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L88).

```ts
declare abstract class Statements implements SqliteExecutor {
	protected readonly database: DatabaseSync;
	protected readonly statements: Map<string, StatementSync>;
	constructor(database: DatabaseSync, statements: Map<string, StatementSync>);
	exec(sql: string): Promise<void>;
	run(sql: string, ...params: SqliteValue[]): Promise<void>;
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number>;
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined>;
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]>;
	protected abstract runOperation<T>(operation: () => T): Promise<T>;
	protected runWriteOperation<T>(operation: () => T): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `database` | [Source](../../../../../packages/core/src/sqlite/node.ts#L89) |
| `statements` | [Source](../../../../../packages/core/src/sqlite/node.ts#L90) |
| `constructor` | [Source](../../../../../packages/core/src/sqlite/node.ts#L92) |
| `exec` | [Source](../../../../../packages/core/src/sqlite/node.ts#L115) |
| `run` | [Source](../../../../../packages/core/src/sqlite/node.ts#L120) |
| `runCounted` | [Source](../../../../../packages/core/src/sqlite/node.ts#L125) |
| `get` | [Source](../../../../../packages/core/src/sqlite/node.ts#L128) |
| `all` | [Source](../../../../../packages/core/src/sqlite/node.ts#L131) |
| `runOperation` | [Source](../../../../../packages/core/src/sqlite/node.ts#L134) |
| `runWriteOperation` | [Source](../../../../../packages/core/src/sqlite/node.ts#L135) |

Referenced declarations: [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `backupNodeSqliteDatabase`

Kind: function.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L501).

```ts
export declare function backupNodeSqliteDatabase(source: string | SqliteDatabase, destinationPath: string, options?: SqliteBackupOptions): Promise<SqliteBackupResult>;
```

Referenced declarations: [`SqliteBackupOptions`](node.md#symbol-sqlitebackupoptions), [`SqliteBackupResult`](node.md#symbol-sqlitebackupresult), [`SqliteDatabase`](database.md#symbol-sqlitedatabase).

## Symbol `openNodeSqliteDatabase`

Kind: function.

[Source declaration](../../../../../packages/core/src/sqlite/node.ts#L404).

```ts
export declare function openNodeSqliteDatabase(path: string, options?: NodeSqliteDatabaseOptions): Promise<NodeSqliteDatabase>;
```

Referenced declarations: [`NodeSqliteDatabase`](node.md#symbol-nodesqlitedatabase), [`NodeSqliteDatabaseOptions`](node.md#symbol-nodesqlitedatabaseoptions).
