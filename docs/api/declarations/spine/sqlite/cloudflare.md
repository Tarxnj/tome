# packages/spine/src/sqlite/cloudflare.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/cloudflare.ts`](../../../../../packages/spine/src/sqlite/cloudflare.ts).

## Symbol `DurableObjectExecutor`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/cloudflare.ts#L63).

```ts
declare abstract class DurableObjectExecutor implements SqliteExecutor {
	protected readonly storage: DurableObjectSqliteStorage;
	constructor(storage: DurableObjectSqliteStorage);
	exec(sql: string): Promise<void>;
	run(sql: string, ...params: SqliteValue[]): Promise<void>;
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number>;
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined>;
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]>;
	protected abstract check(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `storage` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L64) |
| `constructor` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L66) |
| `exec` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L69) |
| `run` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L73) |
| `runCounted` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L77) |
| `get` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L83) |
| `all` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L88) |
| `check` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L95) |

Referenced declarations: [`DurableObjectSqliteStorage`](cloudflare.md#symbol-durableobjectsqlitestorage), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `DurableObjectSqliteDatabase`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/cloudflare.ts#L105).

```ts
export declare class DurableObjectSqliteDatabase extends DurableObjectExecutor implements SqliteDatabase {
	readonly persistent = true;
	constructor(storage: DurableObjectSqliteStorage);
	protected check(): void;
	exec(sql: string): Promise<void>;
	run(sql: string, ...params: SqliteValue[]): Promise<void>;
	runCounted(sql: string, ...params: SqliteValue[]): Promise<number>;
	get<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T | undefined>;
	all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]>;
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L106) |
| `constructor` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L110) |
| `check` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L119) |
| `exec` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L122) |
| `run` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L125) |
| `runCounted` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L128) |
| `get` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L131) |
| `all` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L134) |
| `transaction` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L138) |
| `close` | [Source](../../../../../packages/spine/src/sqlite/cloudflare.ts#L152) |

Referenced declarations: [`DurableObjectExecutor`](cloudflare.md#symbol-durableobjectexecutor), [`DurableObjectSqliteStorage`](cloudflare.md#symbol-durableobjectsqlitestorage), [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteExecutor`](database.md#symbol-sqliteexecutor), [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `DurableObjectSqliteStorage`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/cloudflare.ts#L6).

```ts
export type DurableObjectSqliteStorage = {
	readonly sql: {
		exec(query: string, ...bindings: SqlBinding[]): {
			next(): {
				readonly done?: false;
				readonly value: SqlRow;
			} | {
				readonly done: true;
				readonly value?: undefined;
			};
			toArray(): SqlRow[];
		};
	};
	transaction<T>(closure: () => Promise<T>): Promise<T>;
	setAlarm?(scheduledTime: number | Date): Promise<void>;
	deleteAlarm?(): Promise<void>;
	getAlarm?(): Promise<number | null>;
};
```

Referenced declarations: [`SqlBinding`](cloudflare.md#symbol-sqlbinding), [`SqlRow`](cloudflare.md#symbol-sqlrow).

## Symbol `SqlBinding`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/cloudflare.ts#L4).

```ts
type SqlBinding = ArrayBuffer | string | number | null;
```

## Symbol `SqlRow`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/cloudflare.ts#L5).

```ts
type SqlRow = Record<string, SqlBinding>;
```

Referenced declarations: [`SqlBinding`](cloudflare.md#symbol-sqlbinding).

## Symbol `createDurableObjectAlarmScheduler`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/cloudflare.ts#L24).

```ts
export declare function createDurableObjectAlarmScheduler(storage: Pick<DurableObjectSqliteStorage, "setAlarm" | "deleteAlarm">): (wake: {
	readonly active: boolean;
	readonly at?: number;
}) => Promise<void>;
```

Referenced declarations: [`DurableObjectSqliteStorage`](cloudflare.md#symbol-durableobjectsqlitestorage).
