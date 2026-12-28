# packages/agent/src/engine/in-process-engine.ts

[API index](../../../README.md)

Source: [`packages/agent/src/engine/in-process-engine.ts`](../../../../../packages/agent/src/engine/in-process-engine.ts).

## Symbol `InProcessEngine`

Kind: class.

[Source declaration](../../../../../packages/agent/src/engine/in-process-engine.ts#L85).

```ts
export declare class InProcessEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supportsSchedules = true;
	constructor(options?: InProcessEngineOptions);
	subscribeChanges(listener: () => void): () => void;
	getRunRecord(runId: string): Promise<RunRecord | undefined>;
	taskGraphSource(): SnapshotSource<TaskGraph>;
	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree>;
	listRunRecords(): Promise<readonly RunRecord[]>;
	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void;
	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	canOwnConversation(runId: string, token?: ApplicationTransactionScope): Promise<boolean | undefined>;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	startRunForOwnerInTransaction<I extends EngineJsonValue>(token: ApplicationTransactionScope, ownerRunId: string, options: StartRunOptions<I>): Promise<boolean>;
	/** Publish a registered workflow only if the owning application transaction commits. */
	startRunInTransaction<I extends EngineJsonValue>(transaction: {
		readonly scope: ApplicationTransactionScope;
	}, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	sendSignal<T extends EngineJsonValue>(request: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>, signal?: AbortSignal): Promise<RunOutcome<R>>;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	createSchedule<I extends EngineJsonValue>(request: CreateScheduleOptions<I>): Promise<ScheduleRecord>;
	getSchedule(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule<I extends EngineJsonValue>(scheduleId: string, request: UpdateScheduleOptions<I>): Promise<ScheduleRecord | undefined>;
	pauseSchedule(scheduleId: string): Promise<boolean>;
	resumeSchedule(scheduleId: string): Promise<boolean>;
	deleteSchedule(scheduleId: string): Promise<boolean>;
	triggerSchedule(scheduleId: string): Promise<ScheduleTriggerResult>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `supervisedChildren` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L86) |
| `buffersSignals` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L87) |
| `validatesSignals` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L88) |
| `supportsSchedules` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L89) |
| `constructor` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L118) |
| `subscribeChanges` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L146) |
| `getRunRecord` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L149) |
| `taskGraphSource` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L152) |
| `taskTreeSource` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L155) |
| `listRunRecords` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L159) |
| `register` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L168) |
| `startRunForOwner` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L177) |
| `canOwnConversation` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L181) |
| `startRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L194) |
| `startRunForOwnerInTransaction` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L200) |
| `startRunInTransaction` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L211) |
| `sendSignal` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L383) |
| `getRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L397) |
| `waitForRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L403) |
| `cancelRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L410) |
| `createSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L501) |
| `getSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L514) |
| `listSchedules` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L520) |
| `updateSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L532) |
| `pauseSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L546) |
| `resumeSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L557) |
| `deleteSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L574) |
| `triggerSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L584) |
| `close` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L594) |

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../../core/engine/transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](../../core/engine/schedules.md#symbol-createscheduleoptions), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`InProcessEngineOptions`](in-process-engine.md#symbol-inprocessengineoptions), [`ListSchedulesOptions`](../../core/engine/schedules.md#symbol-listschedulesoptions), [`RunId`](../../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`RunRecord`](../../core/engine/durable-engine.md#symbol-runrecord), [`ScheduleRecord`](../../core/engine/schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](../../core/engine/schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](../../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../../spine/state/index.md#symbol-snapshotsource), [`StartRunOptions`](../../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskGraph`](../../core/engine/task-tree.md#symbol-taskgraph), [`TaskTree`](../../core/engine/task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](../../core/engine/schedules.md#symbol-updatescheduleoptions), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `InProcessEngineOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/engine/in-process-engine.ts#L63).

```ts
export type InProcessEngineOptions = {
	readonly now?: () => number;
	readonly uuid?: () => string;
	/** Completed runs to retain. Accepts a non-negative integer or Infinity. Defaults to 1,000. */
	readonly maxSettledRuns?: number;
	/** Default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly onError?: (error: unknown) => void;
};
```

Referenced declarations: [`RunTerminalParticipant`](../../core/engine/durable-engine.md#symbol-runterminalparticipant).
