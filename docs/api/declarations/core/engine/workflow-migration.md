# packages/core/src/engine/workflow-migration.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/workflow-migration.ts`](../../../../../packages/core/src/engine/workflow-migration.ts).

## Symbol `MigrateRunOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L3).

```ts
export type MigrateRunOptions = {
	readonly toVersion: number;
	readonly migrate: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
};
```

Referenced declarations: [`WorkflowMigrationContext`](durable-engine.md#symbol-workflowmigrationcontext), [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).

## Symbol `encodeSignalSchemas`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L21).

```ts
export declare function encodeSignalSchemas(def: WorkflowDefinition | undefined): string | null;
```

Referenced declarations: [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `validateWorkflowMigration`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/workflow-migration.ts#L32).

```ts
export declare function validateWorkflowMigration(migrated: WorkflowMigrationResult): ReadonlySet<string>;
```

Referenced declarations: [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).
