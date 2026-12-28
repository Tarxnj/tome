# packages/agent/src/store/sqlite/node.ts

[API index](../../../../README.md)

Source: [`packages/agent/src/store/sqlite/node.ts`](../../../../../../packages/agent/src/store/sqlite/node.ts).

## Symbol `openNodeSqliteStore`

Kind: function.

[Source declaration](../../../../../../packages/agent/src/store/sqlite/node.ts#L5).

```ts
export declare function openNodeSqliteStore(path: string, options?: NodeSqliteDatabaseOptions & Omit<SqliteStoreOptions, "ownsDb">): Promise<SqliteConversationStore>;
```

Referenced declarations: [`NodeSqliteDatabaseOptions`](../../../spine/sqlite/node.md#symbol-nodesqlitedatabaseoptions), [`SqliteConversationStore`](conversation-store.md#symbol-sqliteconversationstore), [`SqliteStoreOptions`](conversation-store.md#symbol-sqlitestoreoptions).
