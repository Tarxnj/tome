# packages/kit/src/sqlite/history.ts

[API index](../../../README.md)

Source: [`packages/kit/src/sqlite/history.ts`](../../../../../packages/kit/src/sqlite/history.ts).

## Symbol `History`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/sqlite/history.ts#L17).

```ts
export interface History<T> {
	/** Run once as part of the application's schema migration. */
	readonly schema: string;
	read(sql: SqliteExecutor, id: string, revision?: number): Promise<(Revision & {
		value: T;
	}) | undefined>;
	list(sql: SqliteExecutor, id: string, page?: {
		before?: number;
		limit?: number;
	}): Promise<Revision[]>;
	append(sql: SqliteExecutor, id: string, expected: number, value: T): Promise<number>;
	restore(sql: SqliteExecutor, id: string, expected: number, from: number): Promise<number>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `schema` | [Source](../../../../../packages/kit/src/sqlite/history.ts#L19) |
| `read` | [Source](../../../../../packages/kit/src/sqlite/history.ts#L20) |
| `list` | [Source](../../../../../packages/kit/src/sqlite/history.ts#L21) |
| `append` | [Source](../../../../../packages/kit/src/sqlite/history.ts#L22) |
| `restore` | [Source](../../../../../packages/kit/src/sqlite/history.ts#L23) |

Referenced declarations: [`Revision`](history.md#symbol-revision), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `Revision`

Kind: type.

[Source declaration](../../../../../packages/kit/src/sqlite/history.ts#L16).

```ts
export type Revision = {
	revision: number;
	at: number;
	restored: number | null;
};
```

## Symbol `RevisionUnavailable`

Kind: class.

[Source declaration](../../../../../packages/kit/src/sqlite/history.ts#L10).

```ts
export declare class RevisionUnavailable extends RangeError {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/sqlite/history.ts#L11) |

## Symbol `defineHistory`

Kind: function.

[Source declaration](../../../../../packages/kit/src/sqlite/history.ts#L37).

```ts
export declare function defineHistory<S extends TSchema>(name: string, valueSchema: S, { retain, compact }: {
	retain: number;
	compact?: boolean;
}): History<Static<S>>;
```

Referenced declarations: [`History`](history.md#symbol-history).
