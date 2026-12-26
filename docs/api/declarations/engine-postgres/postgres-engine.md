# packages/engine-postgres/src/postgres-engine.ts

[API index](../../README.md)

Source: [`packages/engine-postgres/src/postgres-engine.ts`](../../../../packages/engine-postgres/src/postgres-engine.ts).

## Symbol `PostgresDurableEngine`

Kind: class.

[Source declaration](../../../../packages/engine-postgres/src/postgres-engine.ts#L109).

```ts
export declare class PostgresDurableEngine implements DurableEngine {
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supervisedChildren = true;
	readonly supportsSchedules = true;
	readonly durableStartIds?: true;
	static open(db: PostgresDatabase, options?: PostgresEngineOptions): Promise<PostgresDurableEngine>;
	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void;
	migrateRun(runId: string, options: MigrateRunOptions): Promise<boolean>;
	startRunInTransaction<I extends EngineJsonValue>(transaction: {
		readonly scope: ApplicationTransactionScope;
	}, options: StartRunOptions<I>): Promise<{
		runId: string;
		created: boolean;
	}>;
	startRunForOwnerInTransaction<I extends EngineJsonValue>(scope: ApplicationTransactionScope, ownerRunId: string, options: StartRunOptions<I>): Promise<boolean>;
	canOwnConversation(runId: string, scope?: ApplicationTransactionScope): Promise<boolean | undefined>;
	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>): Promise<{
		runId: string;
		created: boolean;
	}>;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	sendSignal<T extends EngineJsonValue>(options: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	getRunRecord(runId: string): Promise<PostgresRunRecord | undefined>;
	taskTreeSource(rootRunId: string): import("@tome/spine/state").SnapshotSource<import("@tome/core/engine").TaskTree>;
	taskGraphSource(): import("@tome/spine/state").SnapshotSource<import("@tome/core/engine").TaskGraph>;
	listRunRecords(): Promise<readonly RunRecord[]>;
	listRuns(options?: ListPostgresRunsOptions): Promise<readonly PostgresRunRecord[]>;
	getRunHistory(runId: string): Promise<readonly PostgresJournalEntry[]>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>, signal?: AbortSignal): Promise<RunOutcome<R>>;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	recover(options?: {
		readonly forceReclaimAll?: boolean;
	}): Promise<number>;
	requeueFailedRun(runId: string, options?: {
		readonly resetJournal?: boolean;
	}): Promise<boolean>;
	createSchedule<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord>;
	getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule<I extends EngineJsonValue>(scheduleId: string, patch: UpdateScheduleOptions<I>): Promise<ScheduleRecord | undefined>;
	pauseSchedule(scheduleId: string): Promise<boolean>;
	resumeSchedule(scheduleId: string): Promise<boolean>;
	deleteSchedule(scheduleId: string): Promise<boolean>;
	triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult>;
	/** Run a single scheduling pass (wakes, lease reclaims, due schedules, and queued work). */
	drive(): Promise<void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `buffersSignals` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L110) |
| `validatesSignals` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L111) |
| `supervisedChildren` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L112) |
| `supportsSchedules` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L113) |
| `durableStartIds` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L114) |
| `open` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L204) |
| `register` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L237) |
| `migrateRun` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L247) |
| `startRunInTransaction` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L251) |
| `startRunForOwnerInTransaction` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L258) |
| `canOwnConversation` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L266) |
| `startRunForOwner` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L270) |
| `startRun` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L274) |
| `sendSignal` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L280) |
| `getRun` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L286) |
| `getRunRecord` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L292) |
| `taskTreeSource` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L296) |
| `taskGraphSource` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L300) |
| `listRunRecords` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L303) |
| `listRuns` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L307) |
| `getRunHistory` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L311) |
| `waitForRun` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L315) |
| `cancelRun` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L367) |
| `recover` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L371) |
| `requeueFailedRun` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L375) |
| `createSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L379) |
| `getSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L383) |
| `listSchedules` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L387) |
| `updateSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L391) |
| `pauseSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L398) |
| `resumeSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L402) |
| `deleteSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L406) |
| `triggerSchedule` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L410) |
| `drive` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L477) |
| `close` | [Source](../../../../packages/engine-postgres/src/postgres-engine.ts#L718) |

Referenced declarations: [`ActivityMap`](../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../core/engine/transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](../core/engine/schedules.md#symbol-createscheduleoptions), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`EngineJournalEntry`](../core/engine/persisted-records.md#symbol-enginejournalentry), [`EngineJsonValue`](../core/engine/durable-engine.md#symbol-enginejsonvalue), [`ListPostgresRunsOptions`](engine-records.md#symbol-listpostgresrunsoptions), [`ListSchedulesOptions`](../core/engine/schedules.md#symbol-listschedulesoptions), [`MigrateRunOptions`](../core/engine/workflow-migration.md#symbol-migraterunoptions), [`PersistedRunRecord`](../core/engine/run-record.md#symbol-persistedrunrecord), [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresEngineOptions`](postgres-engine.md#symbol-postgresengineoptions), [`RunId`](../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../core/engine/durable-engine.md#symbol-runoutcome), [`RunRecord`](../core/engine/durable-engine.md#symbol-runrecord), [`ScheduleRecord`](../core/engine/schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](../core/engine/schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../spine/state/index.md#symbol-snapshotsource), [`StartRunOptions`](../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskGraph`](../core/engine/task-tree.md#symbol-taskgraph), [`TaskTree`](../core/engine/task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](../core/engine/schedules.md#symbol-updatescheduleoptions), [`WorkflowDefinition`](../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `PostgresEngineOptions`

Kind: type.

[Source declaration](../../../../packages/engine-postgres/src/postgres-engine.ts#L80).

```ts
export type PostgresEngineOptions = {
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly prefix?: string;
	readonly workerId?: string;
	readonly worker?: boolean;
	readonly concurrency?: number;
	readonly leaseMs?: number;
	readonly pollIntervalMs?: number;
	/** Default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;
	/**
	 * Behavior when a pending run requires workflow/activity code that is not registered on this worker:
	 * - `"fail"`: fail missing activities on claimed runs.
	 * - `"wait"` (default): suspend runs waiting until a worker or hot-reload registers the missing activity/workflow.
	 */
	readonly missingCodePolicy?: "fail" | "wait";
	readonly maxReclaims?: number;
	readonly notifyChannel?: string | false;
	readonly ownsDb?: boolean;
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly onError?: (error: unknown) => void;
};
```

Referenced declarations: [`RunTerminalParticipant`](../core/engine/durable-engine.md#symbol-runterminalparticipant).

## Symbol `postgresEngineFactory`

Kind: value.

[Source declaration](../../../../packages/engine-postgres/src/postgres-engine.ts#L743).

```ts
declare const postgresEngineFactory: import("@tome/core/engine").EngineFactory<PostgresEngineOptions & {
	readonly db: PostgresDatabase;
}, PostgresDurableEngine>;
```

Referenced declarations: [`EngineFactory`](../core/engine/engine-factory.md#symbol-enginefactory), [`PostgresDatabase`](database.md#symbol-postgresdatabase), [`PostgresDurableEngine`](postgres-engine.md#symbol-postgresdurableengine), [`PostgresEngineOptions`](postgres-engine.md#symbol-postgresengineoptions).
