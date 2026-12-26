# packages/engine-sqlite/src/engine-api.ts

[API index](../../README.md)

Source: [`packages/engine-sqlite/src/engine-api.ts`](../../../../packages/engine-sqlite/src/engine-api.ts).

## Symbol `EngineRunStatus`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/engine-api.ts#L3).

```ts
export type EngineRunStatus = RunRecord["status"];
```

Referenced declarations: [`RunRecord`](../core/engine/durable-engine.md#symbol-runrecord).

## Symbol `EngineWakeSchedule`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/engine-api.ts#L5).

```ts
export type EngineWakeSchedule = {
	readonly active: boolean;
	readonly at?: number;
};
```

## Symbol `ListRunsOptions`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/engine-api.ts#L49).

```ts
export type ListRunsOptions = {
	readonly status?: EngineRunStatus | readonly EngineRunStatus[];
	readonly workflow?: string;
	readonly concurrencyKey?: string;
	readonly parentRunId?: string;
	readonly limit?: number;
	readonly cursor?: string;
};
```

Referenced declarations: [`EngineRunStatus`](engine-api.md#symbol-enginerunstatus).

## Symbol `PurgeRunsOptions`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/engine-api.ts#L58).

```ts
export type PurgeRunsOptions = {
	readonly olderThanMs?: number;
	readonly statuses?: readonly ("completed" | "failed" | "cancelled")[];
};
```

## Symbol `SqliteEngineOptions`

Kind: type.

[Source declaration](../../../../packages/engine-sqlite/src/engine-api.ts#L12).

```ts
export type SqliteEngineOptions = {
	readonly prefix?: string;
	readonly workerId?: string;
	readonly worker?: boolean;
	/** Route claims by a top-level positive safe integer in the run input. Null claims runs without a valid key. */
	readonly workerPartition?: {
		readonly field: string;
		readonly value: number | null;
	};
	readonly concurrency?: number;
	readonly leaseMs?: number;
	readonly pollIntervalMs?: number;
	readonly heartbeatThrottleMs?: number;
	/** Default step timeout in milliseconds when StepOptions.timeoutMs is omitted. Defaults to 300000ms (5m); pass 0 to disable. */
	readonly defaultStepTimeoutMs?: number;
	/**
	 * Behavior when a pending run requires workflow/activity code that is not registered on this worker:
	 * - `"fail"`: fail older workflow versions lacking `migrate()` and missing activities.
	 * - `"wait"` (default): leave runs queued/waiting until a worker or hot-reload registers the missing code.
	 */
	readonly missingCodePolicy?: "fail" | "wait";
	readonly maxReclaims?: number;
	readonly reclaimOwnLeasesOnOpen?: boolean;
	readonly ownsDb?: boolean;
	/** Validate current schema; suppress scheduling, lifecycle reconciliation and all mutations. */
	readonly readOnly?: boolean;
	/** Set to false on serverless or Durable Object hosts that schedule wakeups via onWake and drive(). */
	readonly hostTimers?: boolean;
	/** Called when the engine schedules or clears its next wakeup timestamp. */
	readonly onWake?: (wake: EngineWakeSchedule) => void | Promise<void>;
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly onError?: (error: unknown) => void;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
};
```

Referenced declarations: [`EngineWakeSchedule`](engine-api.md#symbol-enginewakeschedule), [`RunTerminalParticipant`](../core/engine/durable-engine.md#symbol-runterminalparticipant).
