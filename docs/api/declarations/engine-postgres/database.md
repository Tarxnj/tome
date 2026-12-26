# packages/engine-postgres/src/database.ts

[API index](../../README.md)

Source: [`packages/engine-postgres/src/database.ts`](../../../../packages/engine-postgres/src/database.ts).

## Symbol `PgLikeClient`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L16).

```ts
export type PgLikeClient = {
	query<T extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{
		readonly rows: readonly T[];
		readonly rowCount?: number | null;
	}>;
	release?(err?: unknown): void;
	on?(event: string, listener: (...args: unknown[]) => void): void;
	off?(event: string, listener: (...args: unknown[]) => void): void;
	removeListener?(event: string, listener: (...args: unknown[]) => void): void;
};
```

## Symbol `PgLikePool`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L28).

```ts
export type PgLikePool = {
	query<T extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{
		readonly rows: readonly T[];
		readonly rowCount?: number | null;
	}>;
	connect(): Promise<PgLikeClient>;
	end?(): Promise<void>;
};
```

Referenced declarations: [`PgLikeClient`](database.md#symbol-pglikeclient).

## Symbol `PgliteLike`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L38).

```ts
export type PgliteLike = {
	query<T extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{
		readonly rows: readonly T[];
		readonly affectedRows?: number;
	}>;
	exec(sql: string): Promise<unknown>;
	transaction<T>(callback: (tx: {
		query<R extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{
			readonly rows: readonly R[];
			readonly affectedRows?: number;
		}>;
		exec(sql: string): Promise<unknown>;
	}) => Promise<T>): Promise<T>;
	listen?(channel: string, callback: (payload: string) => void): Promise<() => Promise<void>>;
	unlisten?(channel: string, callback: (payload: string) => void): Promise<void>;
	close?(): Promise<void>;
};
```

## Symbol `PostgresDatabase`

Kind: interface.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L4).

```ts
export interface PostgresDatabase extends PostgresExecutor {
	/** Whether the backing PostgreSQL database survives process restarts. */
	readonly persistent?: boolean;
	transaction<T>(callback: (tx: PostgresExecutor) => Promise<T>): Promise<T>;
	/** Subscribe to a PostgreSQL LISTEN channel when supported by the underlying driver. */
	listen?(channel: string, onNotification: (payload: string) => void): Promise<() => Promise<void>>;
	/** Send a PostgreSQL NOTIFY wakeup on `channel`. */
	notify?(channel: string, payload?: string): Promise<void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `persistent` | [Source](../../../../packages/engine-postgres/src/database.ts#L6) |
| `transaction` | [Source](../../../../packages/engine-postgres/src/database.ts#L7) |
| `listen` | [Source](../../../../packages/engine-postgres/src/database.ts#L9) |
| `notify` | [Source](../../../../packages/engine-postgres/src/database.ts#L11) |
| `close` | [Source](../../../../packages/engine-postgres/src/database.ts#L12) |

Referenced declarations: [`PostgresExecutor`](../core/engine/transactions.md#symbol-postgresexecutor).

## Symbol `PostgresJsLike`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L59).

```ts
export type PostgresJsLike = {
	unsafe<T extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<readonly T[] & {
		readonly count?: number;
	}>;
	begin<T>(callback: (tx: {
		unsafe<R extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<readonly R[] & {
			readonly count?: number;
		}>;
	}) => Promise<T>): Promise<T>;
	listen?(channel: string, onNotify: (payload: string) => void): Promise<{
		unlisten(): Promise<void>;
	}>;
	end?(): Promise<void>;
};
```

## Symbol `PostgresMigration`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L76).

```ts
export type PostgresMigration = {
	readonly version: number;
	readonly statements: readonly string[];
};
```

## Symbol `applyPostgresMigrations`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L119).

```ts
export declare function applyPostgresMigrations(db: PostgresDatabase, schemaTable: string, migrations: readonly PostgresMigration[]): Promise<number>;
```

Referenced declarations: [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresMigration`](database.md#symbol-postgresmigration).

## Symbol `fromPgPool`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L157).

```ts
export declare function fromPgPool(pool: PgLikePool, options?: {
	readonly persistent?: boolean;
	readonly ownsPool?: boolean;
}): PostgresDatabase;
```

Referenced declarations: [`PgLikePool`](database.md#symbol-pglikepool), [`PostgresDatabase`](database.md#symbol-postgresdatabase).

## Symbol `fromPglite`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L308).

```ts
export declare function fromPglite(pglite: PgliteLike, options?: {
	readonly persistent?: boolean;
	readonly ownsClient?: boolean;
}): PostgresDatabase;
```

Referenced declarations: [`PgliteLike`](database.md#symbol-pglitelike), [`PostgresDatabase`](database.md#symbol-postgresdatabase).

## Symbol `fromPostgresJs`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L367).

```ts
export declare function fromPostgresJs(sqlClient: PostgresJsLike, options?: {
	readonly persistent?: boolean;
	readonly ownsClient?: boolean;
}): PostgresDatabase;
```

Referenced declarations: [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresJsLike`](database.md#symbol-postgresjslike).

## Symbol `toNullableNumber`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L105).

```ts
export declare function toNullableNumber(value: unknown): number | null;
```

## Symbol `toNumber`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L98).

```ts
export declare function toNumber(value: unknown): number;
```

## Symbol `validatePostgresChannel`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L91).

```ts
export declare function validatePostgresChannel(channel: string): string;
```

## Symbol `validatePostgresSchemaPrefix`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L84).

```ts
export declare function validatePostgresSchemaPrefix(prefix: string): string;
```
