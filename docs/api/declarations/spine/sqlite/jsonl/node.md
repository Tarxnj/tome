# packages/spine/src/sqlite/jsonl/node.ts

[API index](../../../../README.md)

Source: [`packages/spine/src/sqlite/jsonl/node.ts`](../../../../../../packages/spine/src/sqlite/jsonl/node.ts).

## Symbol `NodeJsonlDatabase`

Kind: class.

[Source declaration](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L225).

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
| `persistent` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L226) |
| `open` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L243) |
| `transaction` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L304) |
| `exec` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L433) |
| `run` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L436) |
| `runCounted` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L439) |
| `get` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L442) |
| `all` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L445) |
| `close` | [Source](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L448) |

Referenced declarations: [`SqliteDatabase`](../database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../database.md#symbol-sqliteexecutor), [`SqliteValue`](../database.md#symbol-sqlitevalue).

## Symbol `openNodeJsonlDatabase`

Kind: function.

[Source declaration](../../../../../../packages/spine/src/sqlite/jsonl/node.ts#L467).

```ts
export declare function openNodeJsonlDatabase(path: string): Promise<NodeJsonlDatabase>;
```

Referenced declarations: [`NodeJsonlDatabase`](node.md#symbol-nodejsonldatabase).
