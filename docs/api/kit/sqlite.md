# `@tome/kit/sqlite`

[Package reference](README.md)

Source: [`packages/kit/src/sqlite/index.ts`](../../../packages/kit/src/sqlite/index.ts).

49 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`ArchiveTable`](../declarations/kit/sqlite/plugin-archive.md#symbol-archivetable) | type | interface | `ArchiveTable` |
| [`BOUND_LIMIT`](../declarations/kit/sqlite/database.md#symbol-bound_limit) | runtime | value | `BOUND_LIMIT` |
| [`ChangeBatch`](../declarations/kit/sqlite/change-feed.md#symbol-changebatch) | type | type | `ChangeBatch` |
| [`ChangeFeed`](../declarations/kit/sqlite/change-feed.md#symbol-changefeed) | type | interface | `ChangeFeed` |
| [`DocumentConflict`](../declarations/kit/sqlite/documents.md#symbol-documentconflict) | runtime, type | class | `DocumentConflict` |
| [`DocumentEdit`](../declarations/kit/sqlite/documents.md#symbol-documentedit) | type | type | `DocumentEdit` |
| [`DocumentSnapshot`](../declarations/kit/sqlite/documents.md#symbol-documentsnapshot) | type | type | `DocumentSnapshot` |
| [`Documents`](../declarations/kit/sqlite/documents.md#symbol-documents) | type | interface | `Documents` |
| [`History`](../declarations/kit/sqlite/history.md#symbol-history) | type | interface | `History` |
| [`Mirror`](../declarations/kit/sqlite/mirror.md#symbol-mirror) | type | interface | `Mirror` |
| [`MirrorOptions`](../declarations/kit/sqlite/mirror.md#symbol-mirroroptions) | type | interface | `MirrorOptions` |
| [`ObservedSqliteDatabase`](../declarations/kit/sqlite/observation.md#symbol-observedsqlitedatabase) | runtime, type | class | `ObservedSqliteDatabase` |
| [`OperationQueue`](../declarations/kit/sqlite/operation-queue.md#symbol-operationqueue) | runtime, type | class | `OperationQueue` |
| [`PluginArchive`](../declarations/kit/sqlite/plugin-archive.md#symbol-pluginarchive) | type | interface | `PluginArchive` |
| [`PluginArchiveOptions`](../declarations/kit/sqlite/plugin-archive.md#symbol-pluginarchiveoptions) | type | interface | `PluginArchiveOptions` |
| [`PluginData`](../declarations/kit/sqlite/plugin-archive.md#symbol-plugindata) | type | interface | `PluginData` |
| [`Revision`](../declarations/kit/sqlite/history.md#symbol-revision) | type | type | `Revision` |
| [`RevisionUnavailable`](../declarations/kit/sqlite/history.md#symbol-revisionunavailable) | runtime, type | class | `RevisionUnavailable` |
| [`SessionHistory`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistory) | type | interface | `SessionHistory` |
| [`SessionHistoryBundle`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistorybundle) | type | type | `SessionHistoryBundle` |
| [`SessionHistoryChanges`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistorychanges) | type | type | `SessionHistoryChanges` |
| [`SessionHistoryCollision`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistorycollision) | runtime, type | class | `SessionHistoryCollision` |
| [`SessionHistoryCommit`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistorycommit) | type | type | `SessionHistoryCommit` |
| [`SessionHistoryCommitId`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistorycommitid) | type | type | `SessionHistoryCommitId` |
| [`SessionHistoryConflict`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistoryconflict) | runtime, type | class | `SessionHistoryConflict` |
| [`SessionHistoryEdit`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistoryedit) | type | type | `SessionHistoryEdit` |
| [`SessionHistoryInventory`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistoryinventory) | type | type | `SessionHistoryInventory` |
| [`SessionHistoryOptions`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistoryoptions) | type | interface | `SessionHistoryOptions` |
| [`SessionHistoryResolution`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistoryresolution) | type | type | `SessionHistoryResolution` |
| [`SessionHistoryState`](../declarations/kit/sqlite/session-history.md#symbol-sessionhistorystate) | type | type | `SessionHistoryState` |
| [`SqliteDatabase`](../declarations/kit/sqlite/database.md#symbol-sqlitedatabase) | type | interface | `SqliteDatabase` |
| [`SqliteExecutor`](../declarations/kit/sqlite/database.md#symbol-sqliteexecutor) | type | interface | `SqliteExecutor` |
| [`SqliteMigration`](../declarations/kit/sqlite/migrations.md#symbol-sqlitemigration) | type | type | `SqliteMigration` |
| [`SqliteObservationOptions`](../declarations/kit/sqlite/observation.md#symbol-sqliteobservationoptions) | type | type | `SqliteObservationOptions` |
| [`SqliteValue`](../declarations/kit/sqlite/database.md#symbol-sqlitevalue) | type | type | `SqliteValue` |
| [`TransactionalChangeFeed`](../declarations/kit/sqlite/change-feed.md#symbol-transactionalchangefeed) | type | interface | `TransactionalChangeFeed` |
| [`applySqliteMigrations`](../declarations/kit/sqlite/migrations.md#symbol-applysqlitemigrations) | runtime | function | `applySqliteMigrations` |
| [`defineHistory`](../declarations/kit/sqlite/history.md#symbol-definehistory) | runtime | function | `defineHistory` |
| [`initializeSessionHistory`](../declarations/kit/sqlite/session-history.md#symbol-initializesessionhistory) | runtime | function | `initializeSessionHistory` |
| [`openChangeFeed`](../declarations/kit/sqlite/change-feed.md#symbol-openchangefeed) | runtime | function | `openChangeFeed` |
| [`openDocuments`](../declarations/kit/sqlite/documents.md#symbol-opendocuments) | runtime | function | `openDocuments` |
| [`openMirror`](../declarations/kit/sqlite/mirror.md#symbol-openmirror) | runtime | function | `openMirror` |
| [`openObservedSqliteDatabase`](../declarations/kit/sqlite/observation.md#symbol-openobservedsqlitedatabase) | runtime | value | `openObservedSqliteDatabase` |
| [`openPluginArchive`](../declarations/kit/sqlite/plugin-archive.md#symbol-openpluginarchive) | runtime | function | `openPluginArchive` |
| [`openSessionHistory`](../declarations/kit/sqlite/session-history.md#symbol-opensessionhistory) | runtime | function | `openSessionHistory` |
| [`pluginScope`](../declarations/kit/sqlite/plugin-archive.md#symbol-pluginscope) | runtime | function | `pluginScope` |
| [`sqliteDatabaseIdentity`](../declarations/kit/sqlite/observation.md#symbol-sqlitedatabaseidentity) | runtime | value | `sqliteDatabaseIdentity` |
| [`validateSqliteSchemaPrefix`](../declarations/kit/sqlite/schema-prefix.md#symbol-validatesqliteschemaprefix) | runtime | function | `validateSqliteSchemaPrefix` |
| [`withSqliteBindings`](../declarations/kit/sqlite/database.md#symbol-withsqlitebindings) | runtime | function | `withSqliteBindings` |
