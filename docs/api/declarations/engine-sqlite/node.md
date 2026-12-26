# packages/engine-sqlite/src/node.ts

[API index](../../README.md)

Source: [`packages/engine-sqlite/src/node.ts`](../../../../packages/engine-sqlite/src/node.ts).

## Symbol `NodeSqliteEngineOptions`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/node.ts#L7).

```ts
export type NodeSqliteEngineOptions = NodeSqliteDatabaseOptions & Omit<SqliteEngineOptions, "ownsDb">;
```

Referenced declarations: [`NodeSqliteDatabaseOptions`](../spine/sqlite/node.md#symbol-nodesqlitedatabaseoptions), [`SqliteEngineOptions`](engine-api.md#symbol-sqliteengineoptions).

## Symbol `SqliteEngineFactoryOptions`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/node.ts#L30).

```ts
export type SqliteEngineFactoryOptions = ({
	readonly path: string;
	readonly db?: never;
} & NodeSqliteEngineOptions) | ({
	readonly db: SqliteDatabase;
	readonly path?: never;
} & Omit<SqliteEngineOptions, "ownsDb">);
```

Referenced declarations: [`NodeSqliteEngineOptions`](node.md#symbol-nodesqliteengineoptions), [`SqliteDatabase`](../spine/sqlite/database.md#symbol-sqlitedatabase), [`SqliteEngineOptions`](engine-api.md#symbol-sqliteengineoptions).

## Symbol `openNodeSqliteEngine`

Kind: function.

[Source declaration](../../../../packages/engine-sqlite/src/node.ts#L9).

```ts
export declare function openNodeSqliteEngine(path: string, options?: NodeSqliteEngineOptions): Promise<SqliteDurableEngine>;
```

Referenced declarations: [`NodeSqliteEngineOptions`](node.md#symbol-nodesqliteengineoptions), [`SqliteDurableEngine`](sqlite-engine.md#symbol-sqlitedurableengine).

## Symbol `sqliteEngineFactory`

Kind: value.

[Source declaration](../../../../packages/engine-sqlite/src/node.ts#L34).

```ts
declare const sqliteEngineFactory: import("@tome/core/engine").EngineFactory<SqliteEngineFactoryOptions, SqliteDurableEngine>;
```

Referenced declarations: [`EngineFactory`](../core/engine/engine-factory.md#symbol-enginefactory), [`SqliteDurableEngine`](sqlite-engine.md#symbol-sqlitedurableengine), [`SqliteEngineFactoryOptions`](node.md#symbol-sqliteenginefactoryoptions).
