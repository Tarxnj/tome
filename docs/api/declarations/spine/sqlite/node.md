# packages/spine/src/sqlite/node.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/node.ts`](../../../../../packages/spine/src/sqlite/node.ts).

## Symbol `NodeSqliteDatabase`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L164).

```ts
export declare class NodeSqliteDatabase extends Statements implements SqliteDatabase {
	readonly persistent: boolean;
	constructor(database: DatabaseSync, mode?: NodeSqliteMode, writeLockKey?: string, busyBudgetMs?: number, groupCommit?: boolean | SqliteGroupCommitOptions);
	get readOnly(): boolean;
	get groupCommitStats(): {
		readonly batches: number;
		readonly transactions: number;
	};
	/** Use the supplied executor for all operations inside the callback. */
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	readTransaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	/** Finish accepted operations, including any partial write batch. Reject new work as soon as close starts. */
	close(): Promise<void>;
	protected runOperation<T>(operation: () => T): Promise<T>;
	protected runWriteOperation<T>(operation: () => T): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L165) |
| `constructor` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L182) |
| `readOnly` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L210) |
| `groupCommitStats` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L213) |
| `transaction` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L297) |
| `readTransaction` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L323) |
| `close` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L367) |
| `runOperation` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L409) |
| `runWriteOperation` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L412) |

Referenced declarations: [`NodeSqliteMode`](node.md#symbol-nodesqlitemode), [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteGroupCommitOptions`](node.md#symbol-sqlitegroupcommitoptions), [`Statements`](node.md#symbol-statements).

## Symbol `NodeSqliteDatabaseOptions`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L74).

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

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L69).

```ts
export type NodeSqliteMode = "read-write" | "read-only";
```

## Symbol `SqliteBackupOptions`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L470).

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

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L479).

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

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L70).

```ts
export type SqliteGroupCommitOptions = {
	readonly maxBatchSize?: number;
	readonly maxDelayMs?: number;
};
```

## Symbol `Statements`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L89).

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
| `database` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L90) |
| `statements` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L91) |
| `constructor` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L93) |
| `exec` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L116) |
| `run` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L121) |
| `runCounted` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L126) |
| `get` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L129) |
| `all` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L132) |
| `runOperation` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L135) |
| `runWriteOperation` | [Source](../../../../../packages/spine/src/sqlite/node.ts#L136) |

Referenced declarations: [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `backupNodeSqliteDatabase`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L516).

```ts
export declare function backupNodeSqliteDatabase(source: string | SqliteDatabase, destinationPath: string, options?: SqliteBackupOptions): Promise<SqliteBackupResult>;
```

Referenced declarations: [`SqliteBackupOptions`](node.md#symbol-sqlitebackupoptions), [`SqliteBackupResult`](node.md#symbol-sqlitebackupresult), [`SqliteDatabase`](database.md#symbol-sqlitedatabase).

## Symbol `openNodeSqliteDatabase`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/node.ts#L417).

```ts
export declare function openNodeSqliteDatabase(path: string, options?: NodeSqliteDatabaseOptions): Promise<NodeSqliteDatabase>;
```

Referenced declarations: [`NodeSqliteDatabase`](node.md#symbol-nodesqlitedatabase), [`NodeSqliteDatabaseOptions`](node.md#symbol-nodesqlitedatabaseoptions).
