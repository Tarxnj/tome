# packages/spine/src/sqlite/migrations.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/migrations.ts`](../../../../../packages/spine/src/sqlite/migrations.ts).

## Symbol `SqliteMigration`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/migrations.ts#L4).

```ts
export type SqliteMigration = {
	readonly version: number;
	readonly statements: readonly string[];
};
```

## Symbol `applySqliteMigrations`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/migrations.ts#L6).

```ts
export declare function applySqliteMigrations(database: SqliteDatabase, migrations: readonly SqliteMigration[], options: {
	readonly table: string;
}): Promise<void>;
```

Referenced declarations: [`SqliteDatabase`](database.md#symbol-sqlitedatabase), [`SqliteMigration`](migrations.md#symbol-sqlitemigration).
