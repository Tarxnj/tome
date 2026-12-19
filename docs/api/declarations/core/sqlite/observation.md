# packages/core/src/sqlite/observation.ts

[API index](../../../README.md)

Source: [`packages/core/src/sqlite/observation.ts`](../../../../../packages/core/src/sqlite/observation.ts).

## Symbol `ObservedSqliteDatabase`

Kind: class.

[Source declaration](../../../../../packages/core/src/sqlite/observation.ts#L173).

```ts
export declare class ObservedSqliteDatabase implements SqliteDatabase {
	readonly persistent?: boolean;
	/** Identity of the supplied adapter, for same-connection atomic transaction participants. */
	static identity(database: object): object;
	static open(database: SqliteDatabase, options?: SqliteObservationOptions): Promise<ObservedSqliteDatabase>;
	get readOnly(): boolean;
	position(context?: Context): Promise<ObservationPosition>;
	readTransaction<T>(callback: (sql: SqliteExecutor) => Promise<T>): Promise<T>;
	readObservation<T>(read: (sql: SqliteExecutor) => Promise<T>, context?: Context): Promise<ObservationSnapshot<T>>;
	source<T>(read: (sql: SqliteExecutor) => Promise<T>): SnapshotSource<T>;
	subscribeChanges(listener: () => void | Promise<void>): () => void;
	readCommits(after: ObservationCursor, limit?: number): Promise<readonly {
		readonly revision: number;
		readonly committedAt: number;
	}[]>;
	transaction<T>(callback: (sql: SqliteExecutor) => Promise<T>): Promise<T>;
	exec(sql: string): Promise<void>;
	run(sql: string, ...params: SqliteValue[]): Promise<void>;
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number>;
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined>;
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L174) |
| `identity` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L184) |
| `open` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L210) |
| `readOnly` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L255) |
| `position` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L265) |
| `readTransaction` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L274) |
| `readObservation` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L283) |
| `source` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L291) |
| `subscribeChanges` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L298) |
| `readCommits` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L313) |
| `transaction` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L338) |
| `exec` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L369) |
| `run` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L372) |
| `runCounted` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L375) |
| `get` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L378) |
| `all` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L384) |
| `close` | [Source](../../../../../packages/core/src/sqlite/observation.ts#L390) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`ObservationCursor`](../snapshots.md#symbol-observationcursor), [`ObservationPosition`](../snapshots.md#symbol-observationposition), [`ObservationSnapshot`](../snapshots.md#symbol-observationsnapshot), [`SnapshotSource`](../snapshots.md#symbol-snapshotsource), [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteObservationOptions`](observation.md#symbol-sqliteobservationoptions), [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `SqliteObservationOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/observation.ts#L7).

```ts
export type SqliteObservationOptions = {
	readonly prefix?: string;
	readonly retainRevisions?: number;
	/** Validate an existing journal without creating, migrating or repairing it. */
	readonly readOnly?: boolean;
};
```

## Symbol `openObservedSqliteDatabase`

Kind: value.

[Source declaration](../../../../../packages/core/src/sqlite/observation.ts#L399).

```ts
declare const openObservedSqliteDatabase: typeof ObservedSqliteDatabase.open;
```

Referenced declarations: [`ObservedSqliteDatabase`](observation.md#symbol-observedsqlitedatabase).

## Symbol `sqliteDatabaseIdentity`

Kind: value.

[Source declaration](../../../../../packages/core/src/sqlite/observation.ts#L400).

```ts
declare const sqliteDatabaseIdentity: typeof ObservedSqliteDatabase.identity;
```

Referenced declarations: [`ObservedSqliteDatabase`](observation.md#symbol-observedsqlitedatabase).
