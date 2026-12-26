# packages/spine/src/sqlite/expo.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/expo.ts`](../../../../../packages/spine/src/sqlite/expo.ts).

## Symbol `ExpoBinding`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/expo.ts#L5).

```ts
type ExpoBinding = Exclude<SqliteValue, bigint>;
```

Referenced declarations: [`SqliteValue`](database.md#symbol-sqlitevalue).

## Symbol `ExpoSqliteConnection`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/expo.ts#L8).

```ts
export interface ExpoSqliteConnection {
	readonly databasePath: string;
	/** After a statement fails, an adapter without this method must abort the callback's transaction. */
	isInTransactionAsync?(): Promise<boolean>;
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
| `databasePath` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L9) |
| `isInTransactionAsync` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L11) |
| `execAsync` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L12) |
| `runAsync` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L13) |
| `getFirstAsync` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L14) |
| `getAllAsync` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L15) |
| `closeAsync` | [Source](../../../../../packages/spine/src/sqlite/expo.ts#L16) |

Referenced declarations: [`ExpoBinding`](expo.md#symbol-expobinding).

## Symbol `openExpoSqliteDatabase`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/expo.ts#L29).

```ts
export declare function openExpoSqliteDatabase(connection: ExpoSqliteConnection): Promise<SqliteDatabase & Required<Pick<SqliteDatabase, "readTransaction">>>;
```

Referenced declarations: [`ExpoSqliteConnection`](expo.md#symbol-exposqliteconnection), [`SqliteDatabase`](database.md#symbol-sqlitedatabase).
