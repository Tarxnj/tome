# packages/engine-postgres/src/engine-records.ts

[API index](../../README.md)

Source: [`packages/engine-postgres/src/engine-records.ts`](../../../../packages/engine-postgres/src/engine-records.ts).

## Symbol `ListPostgresRunsOptions`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/engine-records.ts#L12).

```ts
export type ListPostgresRunsOptions = {
	readonly status?: PostgresRunStatus | readonly PostgresRunStatus[];
	readonly workflow?: string;
	readonly concurrencyKey?: string;
	readonly parentRunId?: string;
	readonly limit?: number;
};
```

Referenced declarations: [`PostgresRunStatus`](engine-records.md#symbol-postgresrunstatus).

## Symbol `PostgresRunStatus`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/engine-records.ts#L8).

```ts
export type PostgresRunStatus = RunRecord["status"];
```

Referenced declarations: [`RunRecord`](../core/engine/durable-engine.md#symbol-runrecord).
