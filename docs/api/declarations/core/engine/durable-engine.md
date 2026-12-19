# packages/core/src/engine/durable-engine.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/durable-engine.ts`](../../../../../packages/core/src/engine/durable-engine.ts).

## Symbol `ActivityContext`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L105).

```ts
export interface ActivityContext {
	readonly runId: string;
	readonly stepKey: string;
	readonly attempt: number;
	readonly signal: AbortSignal;
	/** Whole-run lease interruptions and the operator ceiling; graceful close and suspension do not increment it. */
	readonly recovery?: {
		readonly reclaims: number;
		readonly maxReclaims: number;
	};
	readonly trace?: Readonly<Record<string, string>>;
	heartbeat?(details?: EngineJsonValue): void;
	/** Commit application writes and this step's durable result in one native engine transaction. */
	commit?<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T>;
	/** Await result() within this activity; adapters may defer child execution until that wait. */
	startChild?<I extends EngineJsonValue, R extends EngineJsonValue>(key: string, options: ChildRunOptions<I>): Promise<ChildRunHandle<R>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `runId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L106) |
| `stepKey` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L107) |
| `attempt` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L108) |
| `signal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L109) |
| `recovery` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L111) |
| `trace` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L112) |
| `heartbeat` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L113) |
| `commit` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L115) |
| `startChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L117) |

Referenced declarations: [`ChildRunHandle`](durable-engine.md#symbol-childrunhandle), [`ChildRunOptions`](durable-engine.md#symbol-childrunoptions), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`StepCommitTransaction`](durable-engine.md#symbol-stepcommittransaction).

## Symbol `ActivityHandler`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L124).

```ts
export type ActivityHandler<I = EngineJsonValue, O = EngineJsonValue> = (input: I, ctx: ActivityContext) => Promise<O>;
```

Referenced declarations: [`ActivityContext`](durable-engine.md#symbol-activitycontext), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `ActivityInput`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L129).

```ts
export type ActivityInput<A extends ActivityMap, K extends keyof A> = [Parameters<A[K]>[0]] extends [never] ? EngineJsonValue : Parameters<A[K]>[0];
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `ActivityMap`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L127).

```ts
export type ActivityMap = Record<string, ActivityHandler<never, unknown>>;
```

Referenced declarations: [`ActivityHandler`](durable-engine.md#symbol-activityhandler).

## Symbol `ActivityOutput`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L134).

```ts
export type ActivityOutput<A extends ActivityMap, K extends keyof A> = StepResult<Awaited<ReturnType<A[K]>>>;
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`StepResult`](durable-engine.md#symbol-stepresult).

## Symbol `ChildRunHandle`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L239).

```ts
export interface ChildRunHandle<R extends EngineJsonValue = EngineJsonValue> {
	readonly runId: RunId<R>;
	result(): Promise<RunOutcome<R>>;
	/** Activity children only. Release the local result waiter while the owning workflow waits by run ID. */
	handoff?(): void;
	cancel(reason?: string): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `runId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L240) |
| `result` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L241) |
| `handoff` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L243) |
| `cancel` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L244) |

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunId`](durable-engine.md#symbol-runid), [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `ChildRunOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L228).

```ts
export type ChildRunOptions<I extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly workflow: string;
	readonly version?: number;
	readonly concurrencyKey?: string;
	readonly input: I;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly trace?: Readonly<Record<string, string>>;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `ChildRunSelection`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L222).

```ts
export type ChildRunSelection<R extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly outcome: RunOutcome<R>;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `DEFAULT_STEP_TIMEOUT_MS`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L20).

```ts
declare const DEFAULT_STEP_TIMEOUT_MS: number;
```

## Symbol `DurableEngine`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L326).

```ts
export interface DurableEngine {
	readonly buffersSignals?: boolean;
	readonly validatesSignals?: boolean;
	readonly supervisedChildren?: true;
	/** Repeated starts with one run ID are idempotent across processes and restarts. */
	readonly durableStartIds?: true;
	/** Engine supports native durable recurring/cron schedules. */
	readonly supportsSchedules?: true;
	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	/** Start a conversation turn under its live owner, or independently after the owner has settled. */
	startRunForOwner?<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	/** Return true when turn admission shares this store transaction, false for a separate backend. */
	startRunForOwnerInTransaction?<I extends EngineJsonValue>(scope: ApplicationTransactionScope, ownerRunId: string, options: StartRunOptions<I>): Promise<boolean>;
	/** Whether a run may own a new conversation. An incompatible transaction returns undefined. */
	canOwnConversation?(runId: string, scope?: ApplicationTransactionScope): Promise<boolean | undefined>;
	sendSignal<T extends EngineJsonValue>(options: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(runId: RunId<R>, signal?: AbortSignal): Promise<RunOutcome<R>>;
	getRunRecord?(runId: string): Promise<RunRecord | undefined>;
	listRunRecords?(): Promise<readonly RunRecord[]>;
	/** Committed full-value ownership views. Persistent engines expose restart-stable cursors. */
	taskTreeSource?(rootRunId: string): SnapshotSource<TaskTree>;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	createSchedule?<I extends EngineJsonValue>(options: CreateScheduleOptions<I>): Promise<ScheduleRecord>;
	getSchedule?(scheduleId: string): Promise<ScheduleRecord | undefined>;
	listSchedules?(options?: ListSchedulesOptions): Promise<readonly ScheduleRecord[]>;
	updateSchedule?<I extends EngineJsonValue>(scheduleId: string, patch: UpdateScheduleOptions<I>): Promise<ScheduleRecord | undefined>;
	pauseSchedule?(scheduleId: string): Promise<boolean>;
	resumeSchedule?(scheduleId: string): Promise<boolean>;
	deleteSchedule?(scheduleId: string): Promise<boolean>;
	triggerSchedule?(scheduleId: string): Promise<ScheduleTriggerResult>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `buffersSignals` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L327) |
| `validatesSignals` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L328) |
| `supervisedChildren` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L329) |
| `durableStartIds` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L331) |
| `supportsSchedules` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L333) |
| `register` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L334) |
| `startRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L335) |
| `startRunForOwner` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L339) |
| `startRunForOwnerInTransaction` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L344) |
| `canOwnConversation` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L350) |
| `sendSignal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L351) |
| `getRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L354) |
| `waitForRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L357) |
| `getRunRecord` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L361) |
| `listRunRecords` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L362) |
| `taskTreeSource` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L364) |
| `cancelRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L365) |
| `createSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L366) |
| `getSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L367) |
| `listSchedules` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L368) |
| `updateSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L369) |
| `pauseSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L373) |
| `resumeSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L374) |
| `deleteSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L375) |
| `triggerSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L376) |
| `close` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L377) |

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](schedules.md#symbol-createscheduleoptions), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`ListSchedulesOptions`](schedules.md#symbol-listschedulesoptions), [`RunId`](durable-engine.md#symbol-runid), [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunRecord`](durable-engine.md#symbol-runrecord), [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../snapshots.md#symbol-snapshotsource), [`StartRunOptions`](durable-engine.md#symbol-startrunoptions), [`TaskTree`](task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](schedules.md#symbol-updatescheduleoptions), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `EngineJsonPrimitive`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L15).

```ts
export type EngineJsonPrimitive = null | boolean | number | string;
```

## Symbol `EngineJsonValue`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L17).

```ts
export type EngineJsonValue = EngineJsonPrimitive | readonly EngineJsonValue[] | {
	readonly [key: string]: EngineJsonValue;
};
```

Referenced declarations: [`EngineJsonPrimitive`](durable-engine.md#symbol-enginejsonprimitive).

## Symbol `RunId`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L164).

```ts
export type RunId<Result extends EngineJsonValue = EngineJsonValue> = string & {
	readonly [runResult]?: Result;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`runResult`](durable-engine.md#symbol-runresult).

## Symbol `RunOutcome`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L167).

```ts
export type RunOutcome<R extends EngineJsonValue = EngineJsonValue> = {
	readonly status: "completed";
	readonly value: R;
} | {
	readonly status: "failed";
	readonly error: {
		readonly message: string;
		readonly code?: string;
	};
} | {
	readonly status: "cancelled";
	readonly reason?: string;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `RunRecord`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L180).

```ts
export type RunRecord = RunState & {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly supervision?: "drain";
	readonly candidateOutcome?: RunOutcome;
};
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunState`](durable-engine.md#symbol-runstate).

## Symbol `RunStartTransition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L190).

```ts
export type RunStartTransition = {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	/** An explicit operator requeue starts a new resource incarnation without reviving retired references. */
	readonly restart?: true;
};
```

## Symbol `RunState`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L173).

```ts
export type RunState = {
	readonly status: "queued" | "running" | "suspended" | "completing";
	readonly outcome?: never;
} | {
	readonly status: "completed";
	readonly outcome: Extract<RunOutcome, {
		status: "completed";
	}>;
} | {
	readonly status: "failed";
	readonly outcome: Extract<RunOutcome, {
		status: "failed";
	}>;
} | {
	readonly status: "cancelled";
	readonly outcome: Extract<RunOutcome, {
		status: "cancelled";
	}>;
};
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `RunTerminalParticipant`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L214).

```ts
export interface RunTerminalParticipant {
	/** Idempotent reconciliation of live run scope; may also be called when an older run is reopened. */
	beforeStart?(transition: RunStartTransition, scope: RunTerminalScope): void | Promise<void>;
	/** Prepare only. SQL writes join the terminal transaction; memory changes use infallible staged callbacks. */
	beforeTerminal(transition: RunTerminalTransition, scope: RunTerminalScope): void | Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `beforeStart` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L216) |
| `beforeTerminal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L218) |

Referenced declarations: [`RunStartTransition`](durable-engine.md#symbol-runstarttransition), [`RunTerminalScope`](durable-engine.md#symbol-runterminalscope), [`RunTerminalTransition`](durable-engine.md#symbol-runterminaltransition).

## Symbol `RunTerminalScope`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L204).

```ts
export type RunTerminalScope = {
	readonly kind: "postgres";
	readonly owner: object;
	readonly sql: PostgresExecutor;
} | {
	readonly kind: "sqlite";
	readonly sql: SqliteExecutor;
	readonly owner: object;
} | {
	readonly kind: "memory";
	readonly applicationScope?: ApplicationTransactionScope;
	stage(apply: () => void): void;
};
```

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`PostgresExecutor`](transactions.md#symbol-postgresexecutor), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `RunTerminalTransition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L199).

```ts
export type RunTerminalTransition = RunStartTransition & {
	readonly outcome: RunOutcome;
};
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunStartTransition`](durable-engine.md#symbol-runstarttransition).

## Symbol `SendSignalOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L317).

```ts
export type SendSignalOptions<T extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly signal: string;
	readonly key: string;
	readonly payload: T;
	readonly validator?: SignalValidator<T>;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SignalValidator`](signal-validation.md#symbol-signalvalidator).

## Symbol `SignalSubscription`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L150).

```ts
export type SignalSubscription<T extends EngineJsonValue = EngineJsonValue> = {
	readonly [signalPayload]?: T;
	readonly signal: string;
	readonly key: string;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`signalPayload`](durable-engine.md#symbol-signalpayload).

## Symbol `SignalWake`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L157).

```ts
export type SignalWake<T extends EngineJsonValue = EngineJsonValue> = {
	readonly kind: "signal";
	readonly signal: string;
	readonly key: string;
	readonly value: T;
} | {
	readonly kind: "timeout";
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `StartRunOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L307).

```ts
export type StartRunOptions<I extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly workflow: string;
	readonly version?: number;
	readonly concurrencyKey?: string;
	readonly input: I;
	readonly trace?: Readonly<Record<string, string>>;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `StepCommitTransaction`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L54).

```ts
export type StepCommitTransaction = {
	readonly kind: "postgres";
	readonly scope: ApplicationTransactionScope;
} | {
	readonly kind: "sqlite";
	readonly sql: SqliteExecutor;
	readonly owner: object;
	readonly scope: ApplicationTransactionScope;
} | {
	readonly kind: "memory";
	readonly scope: ApplicationTransactionScope;
};
```

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `StepOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L47).

```ts
export type StepOptions = {
	readonly retry?: StepRetryPolicy;
	readonly timeoutMs?: number;
	readonly heartbeatTimeoutMs?: number;
};
```

Referenced declarations: [`StepRetryPolicy`](durable-engine.md#symbol-stepretrypolicy).

## Symbol `StepResult`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L132).

```ts
type StepResult<T> = unknown extends T ? EngineJsonValue : T extends void ? null : T;
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `StepRetryPolicy`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L39).

```ts
export type StepRetryPolicy = {
	readonly maxAttempts?: number;
	readonly initialDelayMs?: number;
	readonly maxDelayMs?: number;
	readonly backoffCoefficient?: number;
};
```

## Symbol `WaitCycleError`

Kind: class.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L22).

```ts
export declare class WaitCycleError extends Error {
	readonly code = "WAIT_CYCLE";
	readonly waiterRunId: string;
	readonly targetRunId: string;
	constructor(waiterRunId: string, targetRunId: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L23) |
| `waiterRunId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L24) |
| `targetRunId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L25) |
| `constructor` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L26) |

## Symbol `WorkflowContext`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L248).

```ts
export interface WorkflowContext<A extends ActivityMap = ActivityMap> {
	readonly runId: string;
	readonly signal: AbortSignal;
	now(stepKey: string): Promise<number>;
	uuid(stepKey: string): Promise<string>;
	step<K extends keyof A & string>(stepKey: string, activity: K, input: ActivityInput<A, K>, options?: StepOptions): Promise<ActivityOutput<A, K>>;
	sleepUntil(stepKey: string, timestampMs: number): Promise<void>;
	waitForSignal<T extends EngineJsonValue = EngineJsonValue>(stepKey: string, subscriptions: readonly SignalSubscription<T>[], options?: {
		readonly deadlineMs?: number;
	}): Promise<SignalWake<T>>;
	/** Portable branch-local cleanup. Use the supplied scope for protected operations. */
	withCleanup?<T>(fn: (scope: WorkflowContext<A>) => Promise<T>): Promise<T>;
	/** Legacy callback capture requires a host with native asynchronous context. */
	nonCancellable<T>(fn: () => Promise<T>): Promise<T>;
	startChild<I extends EngineJsonValue, R extends EngineJsonValue>(stepKey: string, options: ChildRunOptions<I>): Promise<ChildRunHandle<R>>;
	waitForChild<R extends EngineJsonValue = EngineJsonValue>(stepKey: string, runId: RunId<R>): Promise<RunOutcome<R>>;
	waitForAnyChild?<R extends EngineJsonValue = EngineJsonValue>(stepKey: string, runIds: readonly RunId<R>[]): Promise<ChildRunSelection<R>>;
	/** Deterministic in-workflow version gate for safely patching in-flight runs. */
	version?(changeId: string, minSupported: number, maxSupported: number): Promise<number>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `runId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L249) |
| `signal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L250) |
| `now` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L251) |
| `uuid` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L252) |
| `step` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L253) |
| `sleepUntil` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L259) |
| `waitForSignal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L260) |
| `withCleanup` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L266) |
| `nonCancellable` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L268) |
| `startChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L269) |
| `waitForChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L273) |
| `waitForAnyChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L274) |
| `version` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L279) |

Referenced declarations: [`ActivityInput`](durable-engine.md#symbol-activityinput), [`ActivityMap`](durable-engine.md#symbol-activitymap), [`ActivityOutput`](durable-engine.md#symbol-activityoutput), [`ChildRunHandle`](durable-engine.md#symbol-childrunhandle), [`ChildRunOptions`](durable-engine.md#symbol-childrunoptions), [`ChildRunSelection`](durable-engine.md#symbol-childrunselection), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunId`](durable-engine.md#symbol-runid), [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`SignalSubscription`](durable-engine.md#symbol-signalsubscription), [`SignalWake`](durable-engine.md#symbol-signalwake), [`StepOptions`](durable-engine.md#symbol-stepoptions).

## Symbol `WorkflowDefinition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L283).

```ts
export type WorkflowDefinition<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue, A extends ActivityMap = ActivityMap> = {
	readonly name: string;
	readonly version?: number;
	/** Stable build identifier for patch gates, including changes to helpers or captured configuration. */
	readonly revision?: string;
	/** Native engines drain owned children by default. Manual workflows choose when to join them. */
	readonly supervision?: "drain" | "manual";
	/** Optional signal validators enforced before storing incoming signals for this workflow. */
	readonly signals?: readonly SignalValidator[];
	/** Optional state migration from an older persisted workflow version to this version. */
	readonly migrate?: (context: WorkflowMigrationContext) => WorkflowMigrationResult;
	run(wf: WorkflowContext<A>, input: I): Promise<R>;
};
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SignalValidator`](signal-validation.md#symbol-signalvalidator), [`WorkflowContext`](durable-engine.md#symbol-workflowcontext), [`WorkflowMigrationContext`](durable-engine.md#symbol-workflowmigrationcontext), [`WorkflowMigrationResult`](durable-engine.md#symbol-workflowmigrationresult).

## Symbol `WorkflowJournalSnapshotEntry`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L68).

```ts
export type WorkflowJournalSnapshotEntry = {
	readonly stepKey: string;
	readonly kind: string;
	readonly activity?: string;
	readonly status: "ok" | "err";
	readonly value: EngineJsonValue;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `WorkflowMigrationContext`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L85).

```ts
export type WorkflowMigrationContext = {
	readonly runId: string;
	readonly workflow: string;
	readonly fromVersion: number;
	readonly toVersion: number;
	readonly input: EngineJsonValue;
	readonly journal: readonly WorkflowJournalSnapshotEntry[];
	/** Buffered unconsumed signals waiting on this run at migration time. */
	readonly signals?: readonly WorkflowSignalSnapshotEntry[];
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`WorkflowJournalSnapshotEntry`](durable-engine.md#symbol-workflowjournalsnapshotentry), [`WorkflowSignalSnapshotEntry`](durable-engine.md#symbol-workflowsignalsnapshotentry).

## Symbol `WorkflowMigrationResult`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L97).

```ts
export type WorkflowMigrationResult = {
	readonly input?: EngineJsonValue;
	readonly journal?: readonly WorkflowJournalSnapshotEntry[];
	/** Optional replacement list of buffered unconsumed signals with migrated payloads. */
	readonly signals?: readonly WorkflowSignalSnapshotEntry[];
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`WorkflowJournalSnapshotEntry`](durable-engine.md#symbol-workflowjournalsnapshotentry), [`WorkflowSignalSnapshotEntry`](durable-engine.md#symbol-workflowsignalsnapshotentry).

## Symbol `WorkflowSignalSnapshotEntry`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L77).

```ts
export type WorkflowSignalSnapshotEntry = {
	readonly signal: string;
	readonly key: string;
	readonly payload: EngineJsonValue;
	readonly createdAt?: number;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `drainsOwnedChildren`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L302).

```ts
export declare function drainsOwnedChildren(mode: WorkflowDefinition["supervision"], parentDrains?: boolean): boolean;
```

Referenced declarations: [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `resolveActivity`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L137).

```ts
export declare function resolveActivity(activities: ActivityMap, name: string): ActivityHandler<EngineJsonValue, unknown> | undefined;
```

Referenced declarations: [`ActivityHandler`](durable-engine.md#symbol-activityhandler), [`ActivityMap`](durable-engine.md#symbol-activitymap), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `runResult`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L161).

```ts
declare const runResult: unique symbol;
```

## Symbol `signalPayload`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L147).

```ts
declare const signalPayload: unique symbol;
```
