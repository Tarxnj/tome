# packages/browser/src/sqlite.ts

[API index](../../README.md)

Source: [`packages/browser/src/sqlite.ts`](../../../../packages/browser/src/sqlite.ts).

## Symbol `BrowserDatabaseBusyError`

Kind: class.

[Source declaration](../../../../packages/browser/src/sqlite.ts#L4).

```ts
export declare class BrowserDatabaseBusyError extends Error {
	constructor(name: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/browser/src/sqlite.ts#L5) |

## Symbol `BrowserSqliteOptions`

Kind: type.

[Source declaration](../../../../packages/browser/src/sqlite.ts#L11).

```ts
export type BrowserSqliteOptions = {
	/** A stable origin-local application name. */
	readonly name: string;
	/** Reject immediately by default, or wait until the previous owner closes. */
	readonly lock?: "reject" | "wait";
	/** Cancels waiting for ownership. Once open, close the returned database. */
	readonly signal?: AbortSignal;
};
```

## Symbol `openOpfsSqlite`

Kind: function.

[Source declaration](../../../../packages/browser/src/sqlite.ts#L78).

```ts
export declare function openOpfsSqlite(sqlite: Sqlite3Static, options: BrowserSqliteOptions): Promise<SqliteDatabase>;
```

Referenced declarations: [`BrowserSqliteOptions`](sqlite.md#symbol-browsersqliteoptions), [`SqliteDatabase`](../core/sqlite/database.md#symbol-sqlitedatabase).
