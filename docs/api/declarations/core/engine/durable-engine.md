# packages/core/src/engine/durable-engine.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/durable-engine.ts`](../../../../../packages/core/src/engine/durable-engine.ts).

## Symbol `ActivityContext`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L107).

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
	/** Await this call to save application writes and this step's result in one transaction. A pending callback can be cancelled on return. */
	commit?<T extends EngineJsonValue>(fn: (tx: StepCommitTransaction) => Promise<T>): Promise<T>;
	/** Restore saved handoffs before returning a cached result. Only prior children of this step qualify. */
	restoreChildHandoffs?(runIds: readonly string[]): void;
	/** Await result() in the activity or hand the wait to the workflow with handoff(). The engine cancels unclaimed work. */
	startChild?<I extends EngineJsonValue, R extends EngineJsonValue>(key: string, options: ChildRunOptions<I>): Promise<ChildRunHandle<R>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `runId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L108) |
| `stepKey` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L109) |
| `attempt` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L110) |
| `signal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L111) |
| `recovery` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L113) |
| `trace` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L114) |
| `heartbeat` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L115) |
| `commit` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L117) |
| `restoreChildHandoffs` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L119) |
| `startChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L121) |

Referenced declarations: [`ChildRunHandle`](durable-engine.md#symbol-childrunhandle), [`ChildRunOptions`](durable-engine.md#symbol-childrunoptions), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`StepCommitTransaction`](durable-engine.md#symbol-stepcommittransaction).

## Symbol `ActivityHandler`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L128).

```ts
export type ActivityHandler<I = EngineJsonValue, O = EngineJsonValue> = (input: I, ctx: ActivityContext) => Promise<O>;
```

Referenced declarations: [`ActivityContext`](durable-engine.md#symbol-activitycontext), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `ActivityInput`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L133).

```ts
export type ActivityInput<A extends ActivityMap, K extends keyof A> = [Parameters<A[K]>[0]] extends [never] ? EngineJsonValue : Parameters<A[K]>[0];
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `ActivityMap`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L131).

```ts
export type ActivityMap = Record<string, ActivityHandler<never, unknown>>;
```

Referenced declarations: [`ActivityHandler`](durable-engine.md#symbol-activityhandler).

## Symbol `ActivityOutput`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L138).

```ts
export type ActivityOutput<A extends ActivityMap, K extends keyof A> = StepResult<Awaited<ReturnType<A[K]>>>;
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`StepResult`](durable-engine.md#symbol-stepresult).

## Symbol `ChildRunHandle`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L242).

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
| `runId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L243) |
| `result` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L244) |
| `handoff` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L246) |
| `cancel` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L247) |

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunId`](durable-engine.md#symbol-runid), [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `ChildRunOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L237).

```ts
export type ChildRunOptions<I extends EngineJsonValue = EngineJsonValue> = StartRunOptions<I> & {
	readonly parentClosePolicy?: "cancel" | "abandon";
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`StartRunOptions`](durable-engine.md#symbol-startrunoptions).

## Symbol `ChildRunSelection`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L231).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L338).

```ts
export interface DurableEngine {
	/** An observer refuses mutations and never claims or recovers work. Pair it with a read-only store. */
	readonly readOnly?: boolean;
	readonly buffersSignals?: boolean;
	readonly validatesSignals?: boolean;
	/** The adapter awaits SendSignalOptions.buffer after validation and before dispatch. */
	readonly supportsSignalBufferCallback?: true;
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
	/** Call before starting workers to cancel the previous caller's transient work under this name. */
	openRunSession?(name: string): Promise<RunSession>;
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
	/** Optional observation of active work across the engine, including detached roots. */
	taskGraphSource?(): SnapshotSource<TaskGraph>;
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
| `readOnly` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L340) |
| `buffersSignals` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L341) |
| `validatesSignals` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L342) |
| `supportsSignalBufferCallback` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L344) |
| `supervisedChildren` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L345) |
| `durableStartIds` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L347) |
| `supportsSchedules` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L349) |
| `register` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L350) |
| `startRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L351) |
| `openRunSession` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L355) |
| `startRunForOwner` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L357) |
| `startRunForOwnerInTransaction` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L362) |
| `canOwnConversation` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L368) |
| `sendSignal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L369) |
| `getRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L372) |
| `waitForRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L375) |
| `getRunRecord` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L379) |
| `listRunRecords` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L380) |
| `taskTreeSource` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L382) |
| `taskGraphSource` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L384) |
| `cancelRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L385) |
| `createSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L386) |
| `getSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L387) |
| `listSchedules` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L388) |
| `updateSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L389) |
| `pauseSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L393) |
| `resumeSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L394) |
| `deleteSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L395) |
| `triggerSchedule` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L396) |
| `close` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L397) |

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`CreateScheduleOptions`](schedules.md#symbol-createscheduleoptions), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`ListSchedulesOptions`](schedules.md#symbol-listschedulesoptions), [`RunId`](durable-engine.md#symbol-runid), [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunRecord`](durable-engine.md#symbol-runrecord), [`RunSession`](durable-engine.md#symbol-runsession), [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`ScheduleTriggerResult`](schedules.md#symbol-scheduletriggerresult), [`SendSignalOptions`](durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../../kit/state/index.md#symbol-snapshotsource), [`StartRunOptions`](durable-engine.md#symbol-startrunoptions), [`TaskGraph`](task-tree.md#symbol-taskgraph), [`TaskTree`](task-tree.md#symbol-tasktree), [`UpdateScheduleOptions`](schedules.md#symbol-updatescheduleoptions), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L168).

```ts
export type RunId<Result extends EngineJsonValue = EngineJsonValue> = string & {
	readonly [runResult]?: Result;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`runResult`](durable-engine.md#symbol-runresult).

## Symbol `RunOutcome`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L171).

```ts
export type RunOutcome<R extends EngineJsonValue = EngineJsonValue> = {
	readonly status: "completed";
	readonly value: R;
} | {
	readonly status: "failed";
	readonly error: {
		readonly name?: string;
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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L187).

```ts
export type RunRecord = RunState & {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly supervision?: "drain";
	readonly candidateOutcome?: RunOutcome;
	/** Roots admitted through a replaceable run session carry its logical name. */
	readonly sessionName?: string;
};
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunState`](durable-engine.md#symbol-runstate).

## Symbol `RunSession`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L331).

```ts
export interface RunSession {
	readonly startRun: DurableEngine["startRun"];
	/** Request cancellation of current roots and their owned work. A stale handle does nothing. */
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `startRun` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L332) |
| `close` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L334) |

Referenced declarations: [`DurableEngine`](durable-engine.md#symbol-durableengine).

## Symbol `RunStartTransition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L199).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L180).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L223).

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
| `beforeStart` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L225) |
| `beforeTerminal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L227) |

Referenced declarations: [`RunStartTransition`](durable-engine.md#symbol-runstarttransition), [`RunTerminalScope`](durable-engine.md#symbol-runterminalscope), [`RunTerminalTransition`](durable-engine.md#symbol-runterminaltransition).

## Symbol `RunTerminalScope`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L213).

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

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`PostgresExecutor`](transactions.md#symbol-postgresexecutor), [`SqliteExecutor`](../../kit/sqlite/database.md#symbol-sqliteexecutor).

## Symbol `RunTerminalTransition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L208).

```ts
export type RunTerminalTransition = RunStartTransition & {
	readonly outcome: RunOutcome;
};
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunStartTransition`](durable-engine.md#symbol-runstarttransition).

## Symbol `SendSignalOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L320).

```ts
export type SendSignalOptions<T extends EngineJsonValue = EngineJsonValue> = {
	readonly runId: string;
	readonly signal: string;
	readonly key: string;
	readonly payload: T;
	readonly validator?: SignalValidator<T>;
	/** Save the validated value before delivery. A duplicate stops dispatch. */
	readonly buffer?: (payload: EngineJsonValue) => Promise<"delivered" | "duplicate">;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SignalValidator`](signal-validation.md#symbol-signalvalidator).

## Symbol `SignalSubscription`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L154).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L161).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L310).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L56).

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

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`SqliteExecutor`](../../kit/sqlite/database.md#symbol-sqliteexecutor).

## Symbol `StepOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L47).

```ts
export type StepOptions = {
	/** Also accept results saved under this exact former activity name at this step key. */
	readonly previousActivity?: string;
	readonly retry?: StepRetryPolicy;
	readonly timeoutMs?: number;
	readonly heartbeatTimeoutMs?: number;
};
```

Referenced declarations: [`StepRetryPolicy`](durable-engine.md#symbol-stepretrypolicy).

## Symbol `StepResult`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L136).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L251).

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
| `runId` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L252) |
| `signal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L253) |
| `now` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L254) |
| `uuid` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L255) |
| `step` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L256) |
| `sleepUntil` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L262) |
| `waitForSignal` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L263) |
| `withCleanup` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L269) |
| `nonCancellable` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L271) |
| `startChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L272) |
| `waitForChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L276) |
| `waitForAnyChild` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L277) |
| `version` | [Source](../../../../../packages/core/src/engine/durable-engine.ts#L282) |

Referenced declarations: [`ActivityInput`](durable-engine.md#symbol-activityinput), [`ActivityMap`](durable-engine.md#symbol-activitymap), [`ActivityOutput`](durable-engine.md#symbol-activityoutput), [`ChildRunHandle`](durable-engine.md#symbol-childrunhandle), [`ChildRunOptions`](durable-engine.md#symbol-childrunoptions), [`ChildRunSelection`](durable-engine.md#symbol-childrunselection), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunId`](durable-engine.md#symbol-runid), [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`SignalSubscription`](durable-engine.md#symbol-signalsubscription), [`SignalWake`](durable-engine.md#symbol-signalwake), [`StepOptions`](durable-engine.md#symbol-stepoptions).

## Symbol `WorkflowDefinition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L286).

```ts
export type WorkflowDefinition<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue, A extends ActivityMap = ActivityMap> = {
	readonly name: string;
	readonly version?: number;
	/** Stable build identifier for patch gates, including changes to helpers or captured configuration. */
	readonly revision?: string;
	/** Native engines drain owned children by default. Manual workflows join explicitly and cancel remaining owned children on return. */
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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L70).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L87).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L99).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L79).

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

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L305).

```ts
export declare function drainsOwnedChildren(mode: WorkflowDefinition["supervision"], parentDrains?: boolean): boolean;
```

Referenced declarations: [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `resolveActivity`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L141).

```ts
export declare function resolveActivity(activities: ActivityMap, name: string): ActivityHandler<EngineJsonValue, unknown> | undefined;
```

Referenced declarations: [`ActivityHandler`](durable-engine.md#symbol-activityhandler), [`ActivityMap`](durable-engine.md#symbol-activitymap), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `runResult`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L165).

```ts
declare const runResult: unique symbol;
```

## Symbol `signalPayload`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/durable-engine.ts#L151).

```ts
declare const signalPayload: unique symbol;
```
