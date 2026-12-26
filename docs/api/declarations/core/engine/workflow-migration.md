# packages/core/src/engine/workflow-migration.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/workflow-migration.ts`](../../../../../packages/core/src/engine/workflow-migration.ts).

## Symbol `MigrateRunOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L14).

```ts
export type MigrateRunOptions = {
	readonly toVersion: number;
	readonly migrate: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
};
```

Referenced declarations: [`WorkflowMigrationContext`](durable-engine.md#symbol-workflowmigrationcontext), [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).

## Symbol `buildWorkflowMigration`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L112).

```ts
export declare function buildWorkflowMigration(row: Pick<PersistedRunRow<SqlNumber>, "run_id" | "workflow" | "version" | "input_json" | "definition_revision" | "signal_schemas_json" | "supervision">, journalRows: readonly PersistedJournalRow<SqlNumber>[], signalRows: readonly {
	signal: string;
	key: string;
	payload_json: string;
	created_at: SqlNumber;
}[], { migrate, toVersion, targetDefinition, }: MigrateRunOptions & {
	readonly targetDefinition: () => WorkflowDefinition | undefined;
}): Promise<{
	migrated: WorkflowMigrationResult;
	seenKeys: ReadonlySet<string>;
	createdAtByKey: Map<string, number>;
	nextInputJson: string;
	revision: string | null;
	nextSignalSchemasJson: string | null;
	nextSupervision: string | null;
}>;
```

Referenced declarations: [`MigrateRunOptions`](workflow-migration.md#symbol-migraterunoptions), [`PersistedJournalRow`](persisted-records.md#symbol-persistedjournalrow), [`PersistedRunRow`](persisted-records.md#symbol-persistedrunrow), [`SqlNumber`](persisted-records.md#symbol-sqlnumber), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition), [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).

## Symbol `encodeSignalSchemas`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L21).

```ts
export declare function encodeSignalSchemas(def: WorkflowDefinition | undefined): string | null;
```

Referenced declarations: [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `prepareRunMigration`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L86).

```ts
export declare function prepareRunMigration(runId: string, { toVersion, migrate }: MigrateRunOptions): {
	toVersion: number;
	migrate: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
	applies(row: Pick<PersistedRunRow<SqlNumber>, "status" | "version" | "workflow">, registered: ReadonlyMap<number, WorkflowDefinition> | undefined): boolean;
};
```

Referenced declarations: [`MigrateRunOptions`](workflow-migration.md#symbol-migraterunoptions), [`PersistedRunRow`](persisted-records.md#symbol-persistedrunrow), [`SqlNumber`](persisted-records.md#symbol-sqlnumber), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition), [`WorkflowMigrationContext`](durable-engine.md#symbol-workflowmigrationcontext), [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).

## Symbol `validateWorkflowMigration`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L32).

```ts
export declare function validateWorkflowMigration(migrated: WorkflowMigrationResult): ReadonlySet<string>;
```

Referenced declarations: [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).
