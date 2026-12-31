# packages/engine-sqlite/src/checkpoint-warning.ts

[API index](../../README.md)

Source: [`packages/engine-sqlite/src/checkpoint-warning.ts`](../../../../packages/engine-sqlite/src/checkpoint-warning.ts).

## Symbol `readCheckpointWarning`

Kind: function.

[Source declaration](../../../../packages/engine-sqlite/src/checkpoint-warning.ts#L14).

```ts
export declare function readCheckpointWarning(sql: SqliteExecutor, runId: string, prefix?: string): Promise<CheckpointWarning | undefined>;
```

Referenced declarations: [`CheckpointWarning`](../core/engine/checkpoint-warning.md#symbol-checkpointwarning), [`SqliteExecutor`](../kit/sqlite/database.md#symbol-sqliteexecutor).
