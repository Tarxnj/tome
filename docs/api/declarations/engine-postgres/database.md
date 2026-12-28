# packages/engine-postgres/src/database.ts

[API index](../../README.md)

Source: [`packages/engine-postgres/src/database.ts`](../../../../packages/engine-postgres/src/database.ts).

## Symbol `PgLikeClient`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L18).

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

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L30).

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

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L40).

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

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L6).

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
| `persistent` | [Source](../../../../packages/engine-postgres/src/database.ts#L8) |
| `transaction` | [Source](../../../../packages/engine-postgres/src/database.ts#L9) |
| `listen` | [Source](../../../../packages/engine-postgres/src/database.ts#L11) |
| `notify` | [Source](../../../../packages/engine-postgres/src/database.ts#L13) |
| `close` | [Source](../../../../packages/engine-postgres/src/database.ts#L14) |

Referenced declarations: [`PostgresExecutor`](../core/engine/transactions.md#symbol-postgresexecutor).

## Symbol `PostgresJsLike`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L61).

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

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L78).

```ts
export type PostgresMigration = {
	readonly version: number;
	readonly statements: readonly string[];
};
```

## Symbol `applyPostgresMigrations`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L131).

```ts
export declare function applyPostgresMigrations(db: PostgresDatabase, schemaTable: string, migrations: readonly PostgresMigration[]): Promise<number>;
```

Referenced declarations: [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresMigration`](database.md#symbol-postgresmigration).

## Symbol `fromPgPool`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L194).

```ts
export declare function fromPgPool(pool: PgLikePool, options?: {
	readonly persistent?: boolean;
	readonly ownsPool?: boolean;
	readonly onListenerError?: (error: unknown) => void;
}): PostgresDatabase;
```

Referenced declarations: [`PgLikePool`](database.md#symbol-pglikepool), [`PostgresDatabase`](database.md#symbol-postgresdatabase).

## Symbol `fromPglite`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L341).

```ts
export declare function fromPglite(pglite: PgliteLike, options?: {
	readonly persistent?: boolean;
	readonly ownsClient?: boolean;
}): PostgresDatabase;
```

Referenced declarations: [`PgliteLike`](database.md#symbol-pglitelike), [`PostgresDatabase`](database.md#symbol-postgresdatabase).

## Symbol `fromPostgresJs`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L387).

```ts
export declare function fromPostgresJs(sqlClient: PostgresJsLike, options?: {
	readonly persistent?: boolean;
	readonly ownsClient?: boolean;
}): PostgresDatabase;
```

Referenced declarations: [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresJsLike`](database.md#symbol-postgresjslike).

## Symbol `toNullableNumber`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L117).

```ts
export declare function toNullableNumber(value: unknown): number | null;
```

## Symbol `toNumber`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L110).

```ts
export declare function toNumber(value: unknown): number;
```

## Symbol `validatePostgresChannel`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L92).

```ts
export declare function validatePostgresChannel(channel: string): string;
```

## Symbol `validatePostgresSchemaPrefix`

Kind: function.

[Source declaration](../../../../packages/engine-postgres/src/database.ts#L85).

```ts
export declare function validatePostgresSchemaPrefix(prefix: string): string;
```
