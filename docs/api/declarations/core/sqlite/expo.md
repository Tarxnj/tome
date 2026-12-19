# packages/core/src/sqlite/expo.ts

[API index](../../../README.md)

Source: [`packages/core/src/sqlite/expo.ts`](../../../../../packages/core/src/sqlite/expo.ts).

## Symbol `ExpoBinding`

Kind: type.

[Source declaration](../../../../../packages/core/src/sqlite/expo.ts#L4).

```ts
type ExpoBinding = Exclude<SqliteValue, bigint>;
```

Referenced declarations: [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `ExpoSqliteConnection`

Kind: interface.

[Source declaration](../../../../../packages/core/src/sqlite/expo.ts#L7).

```ts
export interface ExpoSqliteConnection {
	readonly databasePath: string;
	execAsync(sql: string): Promise<void>;
	runAsync(sql: string, params: ExpoBinding[]): Promise<{
		changes: number;
	}>;
	getFirstAsync(sql: string, params: ExpoBinding[]): Promise<object | null>;
	getAllAsync(sql: string, params: ExpoBinding[]): Promise<object[]>;
	closeAsync(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `databasePath` | [Source](../../../../../packages/core/src/sqlite/expo.ts#L8) |
| `execAsync` | [Source](../../../../../packages/core/src/sqlite/expo.ts#L9) |
| `runAsync` | [Source](../../../../../packages/core/src/sqlite/expo.ts#L10) |
| `getFirstAsync` | [Source](../../../../../packages/core/src/sqlite/expo.ts#L11) |
| `getAllAsync` | [Source](../../../../../packages/core/src/sqlite/expo.ts#L12) |
| `closeAsync` | [Source](../../../../../packages/core/src/sqlite/expo.ts#L13) |

Referenced declarations: [`ExpoBinding`](expo.md#symbol-expobinding).

## Symbol `openExpoSqliteDatabase`

Kind: function.

[Source declaration](../../../../../packages/core/src/sqlite/expo.ts#L26).

```ts
export declare function openExpoSqliteDatabase(connection: ExpoSqliteConnection): Promise<SqliteDatabase & Required<Pick<SqliteDatabase, "readTransaction">>>;
```

Referenced declarations: [`ExpoSqliteConnection`](expo.md#symbol-exposqliteconnection), [`SqliteDatabase`](database.md#symbol-sqlitedatabase).
