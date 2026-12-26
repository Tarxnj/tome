# packages/core/src/engine/transactions.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/transactions.ts`](../../../../../packages/core/src/engine/transactions.ts).

## Symbol `ActiveScope`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L45).

```ts
type ActiveScope = ScopeBackend & ScopeHooks;
```

Referenced declarations: [`ScopeBackend`](transactions.md#symbol-scopebackend), [`ScopeHooks`](transactions.md#symbol-scopehooks).

## Symbol `ApplicationTransactionScope`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L21).

```ts
export type ApplicationTransactionScope = {
	readonly kind: "sqlite" | "memory" | "postgres";
};
```

## Symbol `PostgresExecutor`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L12).

```ts
export interface PostgresExecutor {
	query<T extends object = Record<string, unknown>>(sql: string, params?: readonly PostgresValue[]): Promise<PostgresQueryResult<T>>;
	exec(sql: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `query` | [Source](../../../../../packages/core/src/engine/transactions.ts#L13) |
| `exec` | [Source](../../../../../packages/core/src/engine/transactions.ts#L17) |

Referenced declarations: [`PostgresQueryResult`](transactions.md#symbol-postgresqueryresult), [`PostgresValue`](transactions.md#symbol-postgresvalue).

## Symbol `PostgresQueryResult`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L7).

```ts
export type PostgresQueryResult<T extends object = Record<string, unknown>> = {
	readonly rows: readonly T[];
	readonly rowCount?: number | null;
};
```

## Symbol `PostgresValue`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L5).

```ts
export type PostgresValue = null | boolean | number | bigint | string | Uint8Array;
```

## Symbol `ScopeBackend`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L31).

```ts
type ScopeBackend = {
	readonly kind: "postgres";
	readonly owner: object;
	readonly sql: PostgresExecutor;
} | {
	readonly kind: "sqlite";
	readonly owner: object;
	readonly sql: SqliteExecutor;
} | {
	readonly kind: "memory";
	readonly owner: object;
};
```

Referenced declarations: [`PostgresExecutor`](transactions.md#symbol-postgresexecutor), [`SqliteExecutor`](../../spine/sqlite/database.md#symbol-sqliteexecutor).

## Symbol `ScopeHooks`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L36).

```ts
type ScopeHooks = {
	assertActive(): void;
	validate(check: () => void): void;
	stage(apply: () => void): void;
	afterCommit(effect: () => void): void;
	onRollback(effect: () => void): void;
	fail(error: unknown): void;
};
```

## Symbol `TransactionalDurableEngine`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L24).

```ts
export interface TransactionalDurableEngine extends DurableEngine {
	startRunInTransaction<I extends EngineJsonValue>(transaction: {
		readonly scope: ApplicationTransactionScope;
	}, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `startRunInTransaction` | [Source](../../../../../packages/core/src/engine/transactions.ts#L25) |

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`DurableEngine`](durable-engine.md#symbol-durableengine), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`StartRunOptions`](durable-engine.md#symbol-startrunoptions).

## Symbol `createApplicationTransactionScope`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L54).

```ts
export declare function createApplicationTransactionScope(backend: ScopeBackend): {
	readonly scope: ApplicationTransactionScope;
	validate(): void;
	apply(): void;
	commit(): void;
	rollback(): void;
};
```

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`ScopeBackend`](transactions.md#symbol-scopebackend).

## Symbol `useApplicationTransactionScope`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/transactions.ts#L136).

```ts
export declare function useApplicationTransactionScope(scope: ApplicationTransactionScope): ActiveScope;
```

Referenced declarations: [`ActiveScope`](transactions.md#symbol-activescope), [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope).
