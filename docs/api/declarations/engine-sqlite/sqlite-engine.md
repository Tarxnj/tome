# packages/engine-sqlite/src/sqlite-engine.ts

[API index](../../README.md)

Source: [`packages/engine-sqlite/src/sqlite-engine.ts`](../../../../packages/engine-sqlite/src/sqlite-engine.ts).

## Symbol `SqliteDurableEngine`

Kind: class.

[Source declaration](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L95).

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
	get readOnly(): boolean;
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
	/** Replace previous temporary work for this caller before registering workers. */
	openRunSession(name: string): Promise<import("@tome/core/engine").RunSession>;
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
	taskGraphSource(): SnapshotSource<TaskGraph>;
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
| `buffersSignals` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L96) |
| `validatesSignals` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L97) |
| `supervisedChildren` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L98) |
| `supportsSchedules` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L99) |
| `durableStartIds` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L100) |
| `open` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L220) |
| `readOnly` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L258) |
| `workerId` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L261) |
| `register` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L291) |
| `migrateRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L302) |
| `canOwnConversation` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L306) |
| `startRunForOwner` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L310) |
| `startRunForOwnerInTransaction` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L314) |
| `openRunSession` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L323) |
| `startRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L327) |
| `startRunInTransaction` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L334) |
| `sendSignal` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L341) |
| `getRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L347) |
| `getRunRecord` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L353) |
| `listRunRecords` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L357) |
| `taskGraphSource` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L361) |
| `taskTreeSource` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L364) |
| `getRunHistory` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L368) |
| `listRuns` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L372) |
| `recover` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L378) |
| `requeueFailedRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L382) |
| `purgeSettledRuns` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L386) |
| `waitForRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L390) |
| `cancelRun` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L445) |
| `close` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L473) |
| `createSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L514) |
| `getSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L518) |
| `listSchedules` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L522) |
| `updateSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L526) |
| `pauseSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L533) |
| `resumeSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L537) |
| `deleteSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L541) |
| `triggerSchedule` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L545) |
| `listRunnablePartitions` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L550) |
| `nextWake` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L554) |
| `drive` | [Source](../../../../packages/engine-sqlite/src/sqlite-engine.ts#L602) |

Referenced declarations: [`ActivityMap`](../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../core/engine/transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](../core/engine/schedules.md#symbol-createscheduleoptions), [`DurableEngine`](../core/engine/durable-engine.md#symbol-durableengine), [`EngineJournalEntry`](../core/engine/persisted-records.md#symbol-enginejournalentry), [`EngineJsonValue`](../core/engine/durable-engine.md#symbol-enginejsonvalue), [`EngineWakeSchedule`](engine-api.md#symbol-enginewakeschedule), [`ListRunsOptions`](engine-api.md#symbol-listrunsoptions), [`ListSchedulesOptions`](../core/engine/schedules.md#symbol-listschedulesoptions), [`MigrateRunOptions`](../core/engine/workflow-migration.md#symbol-migraterunoptions), [`PurgeRunsOptions`](engine-api.md#symbol-purgerunsoptions), [`RunId`](../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../core/engine/durable-engine.md#symbol-runoutcome), [`RunSession`](../core/engine/durable-engine.md#symbol-runsession), [`ScheduleRecord`](../core/engine/schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](../core/engine/schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../kit/state/index.md#symbol-snapshotsource), [`SqliteDatabase`](../kit/sqlite/database.md#symbol-sqlitedatabase), [`SqliteEngineOptions`](engine-api.md#symbol-sqliteengineoptions), [`StartRunOptions`](../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskGraph`](../core/engine/task-tree.md#symbol-taskgraph), [`TaskTree`](../core/engine/task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](../core/engine/schedules.md#symbol-updatescheduleoptions), [`WorkerRunRecord`](../core/engine/persisted-records.md#symbol-workerrunrecord), [`WorkflowDefinition`](../core/engine/durable-engine.md#symbol-workflowdefinition).
