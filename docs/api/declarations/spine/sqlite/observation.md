# packages/spine/src/sqlite/observation.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/observation.ts`](../../../../../packages/spine/src/sqlite/observation.ts).

## Symbol `ObservedSqliteDatabase`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/observation.ts#L47).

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
	/** A single journal watch covers all live handles on this database. */
	observeCommits(changed: () => void, ended: (reason?: unknown) => void): () => void;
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
| `persistent` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L48) |
| `identity` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L58) |
| `open` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L84) |
| `readOnly` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L129) |
| `position` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L139) |
| `readTransaction` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L149) |
| `readObservation` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L158) |
| `source` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L169) |
| `subscribeChanges` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L176) |
| `observeCommits` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L199) |
| `readCommits` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L235) |
| `transaction` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L261) |
| `exec` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L301) |
| `run` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L304) |
| `runCounted` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L307) |
| `get` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L310) |
| `all` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L316) |
| `close` | [Source](../../../../../packages/spine/src/sqlite/observation.ts#L322) |

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`ObservationCursor`](../state/cursor.md#symbol-observationcursor), [`ObservationPosition`](../state/cursor.md#symbol-observationposition), [`ObservationSnapshot`](../state/index.md#symbol-observationsnapshot), [`SnapshotSource`](../state/index.md#symbol-snapshotsource), [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteObservationOptions`](observation.md#symbol-sqliteobservationoptions), [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `SqliteObservationOptions`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/observation.ts#L15).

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

[Source declaration](../../../../../packages/spine/src/sqlite/observation.ts#L331).

```ts
declare const openObservedSqliteDatabase: typeof ObservedSqliteDatabase.open;
```

Referenced declarations: [`ObservedSqliteDatabase`](observation.md#symbol-observedsqlitedatabase).

## Symbol `sqliteDatabaseIdentity`

Kind: value.

[Source declaration](../../../../../packages/spine/src/sqlite/observation.ts#L332).

```ts
declare const sqliteDatabaseIdentity: typeof ObservedSqliteDatabase.identity;
```

Referenced declarations: [`ObservedSqliteDatabase`](observation.md#symbol-observedsqlitedatabase).
