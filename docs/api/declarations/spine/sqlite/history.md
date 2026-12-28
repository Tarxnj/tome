# packages/spine/src/sqlite/history.ts

[API index](../../../README.md)

Source: [`packages/spine/src/sqlite/history.ts`](../../../../../packages/spine/src/sqlite/history.ts).

## Symbol `History`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/sqlite/history.ts#L16).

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
| `schema` | [Source](../../../../../packages/spine/src/sqlite/history.ts#L18) |
| `read` | [Source](../../../../../packages/spine/src/sqlite/history.ts#L19) |
| `list` | [Source](../../../../../packages/spine/src/sqlite/history.ts#L20) |
| `append` | [Source](../../../../../packages/spine/src/sqlite/history.ts#L21) |
| `restore` | [Source](../../../../../packages/spine/src/sqlite/history.ts#L22) |

Referenced declarations: [`Revision`](history.md#symbol-revision), [`SqliteExecutor`](database.md#symbol-sqliteexecutor).

## Symbol `Revision`

Kind: type.

[Source declaration](../../../../../packages/spine/src/sqlite/history.ts#L15).

```ts
export type Revision = {
	revision: number;
	at: number;
	restored: number | null;
};
```

## Symbol `RevisionUnavailable`

Kind: class.

[Source declaration](../../../../../packages/spine/src/sqlite/history.ts#L9).

```ts
export declare class RevisionUnavailable extends RangeError {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/sqlite/history.ts#L10) |

## Symbol `defineHistory`

Kind: function.

[Source declaration](../../../../../packages/spine/src/sqlite/history.ts#L31).

```ts
export declare function defineHistory<S extends TSchema>(name: string, valueSchema: S, { retain }: {
	retain: number;
}): History<Static<S>>;
```

Referenced declarations: [`History`](history.md#symbol-history).
