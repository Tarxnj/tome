# packages/core/src/sqlite/jsonl/node.ts

[API index](../../../../README.md)

Source: [`packages/core/src/sqlite/jsonl/node.ts`](../../../../../../packages/core/src/sqlite/jsonl/node.ts).

## Symbol `NodeJsonlDatabase`

Kind: class.

[Source declaration](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L177).

```ts
export declare class NodeJsonlDatabase implements SqliteDatabase {
	readonly persistent = true;
	static open(path: string): Promise<NodeJsonlDatabase>;
	transaction<T>(callback: (transaction: SqliteExecutor) => Promise<T>): Promise<T>;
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
| `persistent` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L178) |
| `open` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L195) |
| `transaction` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L260) |
| `exec` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L387) |
| `run` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L390) |
| `runCounted` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L393) |
| `get` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L396) |
| `all` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L399) |
| `close` | [Source](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L402) |

Referenced declarations: [`SqliteDatabase`](../database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../database.md#symbol-sqliteexecutor), [`SqliteValue`](../database.md#symbol-sqlitevalue).

## Symbol `openNodeJsonlDatabase`

Kind: function.

[Source declaration](../../../../../../packages/core/src/sqlite/jsonl/node.ts#L421).

```ts
export declare function openNodeJsonlDatabase(path: string): Promise<NodeJsonlDatabase>;
```

Referenced declarations: [`NodeJsonlDatabase`](node.md#symbol-nodejsonldatabase).
