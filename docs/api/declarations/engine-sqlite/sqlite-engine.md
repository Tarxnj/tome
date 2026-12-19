# packages/engine-sqlite/src/sqlite-engine.ts

[API index](../../README.md)

Source: [`packages/engine-sqlite/src/sqlite-engine.ts`](../../../../packages/engine-sqlite/src/sqlite-engine.ts).

## Symbol `SqliteDurableEngine`

Kind: class.

[Source declaration](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L87).

<details>
<summary>Declaration</summary>

```ts
export declare class SqliteDurableEngine implements DurableEngine {
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supervisedChildren = true;
	readonly supportsSchedules = true;
	readonly durableStartIds?: true;
	static open(db: SqliteDatabase, options?: SqliteEngineOptions): Promise<SqliteDurableEngine>;
	get workerId(): string;
	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void;
	migrateRun(runId: string, options: MigrateRunOptions): Promise<boolean>;
	canOwnConversation(runId: string, token?: ApplicationTransactionScope): Promise<boolean | undefined>;
	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>): Promise<{
		runId: string;
		created: boolean;
	}>;
	startRunForOwnerInTransaction<I extends EngineJsonValue>(token: ApplicationTransactionScope, ownerRunId: string, options: StartRunOptions<I>): Promise<boolean>;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	/** Admit a registered workflow together with the owning store's host and document writes. */
	startRunInTransaction<I extends EngineJsonValue>(transaction: {
		readonly scope: ApplicationTransactionScope;
	}, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	sendSignal<T extends EngineJsonValue>(options: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	getRunRecord(runId: string): Promise<EngineRunRecord | undefined>;
	listRunRecords(): Promise<readonly EngineRunRecord[]>;
	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree>;
	getRunHistory(runId: string): Promise<readonly EngineJournalEntry[]>;
	listRuns(options?: ListRunsOptions): Promise<{
		readonly items: readonly EngineRunRecord[];
		readonly next?: string;
	}>;
	recover(options?: {
		readonly forceReclaimAll?: boolean;
		readonly reclaimOwnLeases?: boolean;
	}): Promise<number>;
	requeueFailedRun(runId: string, options?: {
		readonly resetJournal?: boolean;
	}): Promise<boolean>;
	purgeSettledRuns(options?: PurgeRunsOptions): Promise<number>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>, signal?: AbortSignal): Promise<RunOutcome<R>>;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	close(): Promise<void>;
	createSchedule<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord>;
	getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule<I extends EngineJsonValue>(scheduleId: string, patch: UpdateScheduleOptions<I>): Promise<ScheduleRecord | undefined>;
	pauseSchedule(scheduleId: string): Promise<boolean>;
	resumeSchedule(scheduleId: string): Promise<boolean>;
	deleteSchedule(scheduleId: string): Promise<boolean>;
	triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult>;
	/** Discover active and ready partitions, including due timers, without loading run payloads. */
	listRunnablePartitions(): Promise<number[]>;
	nextWake(): Promise<EngineWakeSchedule>;
	drive(options?: {
		readonly signal?: AbortSignal;
	}): Promise<EngineWakeSchedule>;
}
```

</details>

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `buffersSignals` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L88) |
| `validatesSignals` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L89) |
| `supervisedChildren` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L90) |
| `supportsSchedules` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L91) |
| `durableStartIds` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L92) |
| `open` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L217) |
| `workerId` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L255) |
| `register` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L285) |
| `migrateRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L296) |
| `canOwnConversation` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L327) |
| `startRunForOwner` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L343) |
| `startRunForOwnerInTransaction` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L359) |
| `startRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L375) |
| `startRunInTransaction` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L386) |
| `sendSignal` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L457) |
| `getRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L469) |
| `getRunRecord` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L479) |
| `listRunRecords` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L484) |
| `taskTreeSource` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L489) |
| `getRunHistory` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L504) |
| `listRuns` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L512) |
| `recover` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L556) |
| `requeueFailedRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L592) |
| `purgeSettledRuns` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L634) |
| `waitForRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L673) |
| `cancelRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L784) |
| `close` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L814) |
| `createSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L880) |
| `getSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L888) |
| `listSchedules` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L892) |
| `updateSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L896) |
| `pauseSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L907) |
| `resumeSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L913) |
| `deleteSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L921) |
| `triggerSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L927) |
| `listRunnablePartitions` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L1107) |
| `nextWake` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L1119) |
| `drive` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L1248) |

Referenced declarations: [`ActivityMap`](../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../core/engine/transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](../core/engine/schedules.md#symbol-createscheduleoptions), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`EngineJournalEntry`](../core/engine/persisted-records.md#symbol-enginejournalentry), [`EngineJsonValue`](../core/engine/durable-engine.md#symbol-enginejsonvalue), [`EngineWakeSchedule`](engine-api.md#symbol-enginewakeschedule), [`ListRunsOptions`](engine-api.md#symbol-listrunsoptions), [`ListSchedulesOptions`](../core/engine/schedules.md#symbol-listschedulesoptions), [`MigrateRunOptions`](../core/engine/workflow-migration.md#symbol-migraterunoptions), [`PersistedRunRecord`](../core/engine/run-record.md#symbol-persistedrunrecord), [`PurgeRunsOptions`](engine-api.md#symbol-purgerunsoptions), [`RunId`](../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../core/engine/durable-engine.md#symbol-runoutcome), [`ScheduleRecord`](../core/engine/schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](../core/engine/schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../core/snapshots.md#symbol-snapshotsource), [`SqliteDatabase`](../core/sqlite/database.md#symbol-sqlitedatabase), [`SqliteEngineOptions`](engine-api.md#symbol-sqliteengineoptions), [`StartRunOptions`](../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskTree`](../core/engine/task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](../core/engine/schedules.md#symbol-updatescheduleoptions), [`WorkflowDefinition`](../core/engine/durable-engine.md#symbol-workflowdefinition).
