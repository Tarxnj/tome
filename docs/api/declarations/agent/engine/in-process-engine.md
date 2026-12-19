# packages/agent/src/engine/in-process-engine.ts

[API index](../../../README.md)

Source: [`packages/agent/src/engine/in-process-engine.ts`](../../../../../packages/agent/src/engine/in-process-engine.ts).

## Symbol `InProcessEngine`

Kind: class.

[Source declaration](../../../../../packages/agent/src/engine/in-process-engine.ts#L63).

```ts
export declare class InProcessEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	readonly supportsSchedules = true;
	constructor(options?: InProcessEngineOptions);
	subscribeChanges(listener: () => void): () => void;
	getRunRecord(runId: string): Promise<RunRecord | undefined>;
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
	sendSignal<T extends EngineJsonValue>(options: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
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
| `supervisedChildren` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L64) |
| `buffersSignals` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L65) |
| `validatesSignals` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L66) |
| `supportsSchedules` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L67) |
| `constructor` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L98) |
| `subscribeChanges` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L121) |
| `getRunRecord` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L148) |
| `taskTreeSource` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L153) |
| `listRunRecords` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L181) |
| `register` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L186) |
| `startRunForOwner` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L195) |
| `canOwnConversation` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L199) |
| `startRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L216) |
| `startRunForOwnerInTransaction` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L222) |
| `startRunInTransaction` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L233) |
| `sendSignal` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L456) |
| `getRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L469) |
| `waitForRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L478) |
| `cancelRun` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L487) |
| `createSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L566) |
| `getSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L578) |
| `listSchedules` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L583) |
| `updateSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L597) |
| `pauseSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L610) |
| `resumeSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L620) |
| `deleteSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L636) |
| `triggerSchedule` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L645) |
| `close` | [Source](../../../../../packages/agent/src/engine/in-process-engine.ts#L685) |

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../../core/engine/transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](../../core/engine/schedules.md#symbol-createscheduleoptions), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`InProcessEngineOptions`](in-process-engine.md#symbol-inprocessengineoptions), [`ListSchedulesOptions`](../../core/engine/schedules.md#symbol-listschedulesoptions), [`RunId`](../../core/engine/durable-engine.md#symbol-runid), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`RunRecord`](../../core/engine/durable-engine.md#symbol-runrecord), [`ScheduleRecord`](../../core/engine/schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](../../core/engine/schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](../../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../../core/snapshots.md#symbol-snapshotsource), [`StartRunOptions`](../../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskTree`](../../core/engine/task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](../../core/engine/schedules.md#symbol-updatescheduleoptions), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `InProcessEngineOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/engine/in-process-engine.ts#L44).

```ts
export type InProcessEngineOptions = {
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly maxSettledRuns?: number;
	/** Default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly onError?: (error: unknown) => void;
};
```

Referenced declarations: [`RunTerminalParticipant`](../../core/engine/durable-engine.md#symbol-runterminalparticipant).
