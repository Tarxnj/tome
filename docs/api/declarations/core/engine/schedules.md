# packages/core/src/engine/schedules.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/schedules.ts`](../../../../../packages/core/src/engine/schedules.ts).

## Symbol `CreateScheduleOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L16).

```ts
export type CreateScheduleOptions<I extends EngineJsonValue = EngineJsonValue> = {
	readonly scheduleId: string;
	readonly spec: ScheduleSpec;
	readonly workflow: string;
	readonly version?: number;
	readonly input: I;
	readonly concurrencyKey?: string;
	readonly overlap?: ScheduleOverlapPolicy;
	readonly misfire?: ScheduleMisfirePolicy;
	readonly paused?: boolean;
	readonly maxRuns?: number;
	readonly metadata?: Readonly<Record<string, EngineJsonValue>>;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`ScheduleMisfirePolicy`](schedules.md#symbol-schedulemisfirepolicy), [`ScheduleOverlapPolicy`](schedules.md#symbol-scheduleoverlappolicy), [`ScheduleSpec`](schedules.md#symbol-schedulespec).

## Symbol `ListSchedulesOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L45).

```ts
export type ListSchedulesOptions = {
	readonly paused?: boolean;
	readonly workflow?: string;
};
```

## Symbol `ParsedCronExpression`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L80).

```ts
export type ParsedCronExpression = {
	readonly expression: string;
	readonly minutes: ReadonlySet<number>;
	readonly hours: ReadonlySet<number>;
	readonly daysOfMonth: ReadonlySet<number>;
	readonly months: ReadonlySet<number>;
	readonly daysOfWeek: ReadonlySet<number>;
	readonly dayOfMonthWildcard: boolean;
	readonly dayOfWeekWildcard: boolean;
};
```

## Symbol `ScheduleMisfirePolicy`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L13).

```ts
export type ScheduleMisfirePolicy = "fire_once" | "skip";
```

## Symbol `ScheduleOverlapPolicy`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L11).

```ts
export type ScheduleOverlapPolicy = "skip" | "allow" | "cancel_previous";
```

## Symbol `ScheduleRecord`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L51).

```ts
export type ScheduleRecord = {
	readonly scheduleId: string;
	readonly spec: ScheduleSpec;
	readonly workflow: string;
	readonly version?: number;
	readonly input: EngineJsonValue;
	readonly concurrencyKey?: string;
	readonly overlap: ScheduleOverlapPolicy;
	readonly misfire: ScheduleMisfirePolicy;
	readonly paused: boolean;
	readonly nextRunAt?: number;
	readonly lastRunAt?: number;
	readonly lastRunId?: string;
	readonly runCount: number;
	readonly maxRuns?: number;
	readonly metadata?: Readonly<Record<string, EngineJsonValue>>;
	readonly createdAt: number;
	readonly updatedAt: number;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`ScheduleMisfirePolicy`](schedules.md#symbol-schedulemisfirepolicy), [`ScheduleOverlapPolicy`](schedules.md#symbol-scheduleoverlappolicy), [`ScheduleSpec`](schedules.md#symbol-schedulespec).

## Symbol `ScheduleSpec`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L6).

```ts
export type ScheduleSpec = {
	readonly kind: "cron";
	readonly expression: string;
	readonly timezone?: string;
} | {
	readonly kind: "interval";
	readonly everyMs: number;
};
```

## Symbol `ScheduleTriggerResult`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L72).

```ts
export type ScheduleTriggerResult = {
	readonly scheduleId: string;
	readonly scheduledFor: number;
	readonly action: "started" | "skipped_overlap" | "completed_cap";
	readonly runId?: string;
};
```

## Symbol `UpdateScheduleOptions`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L31).

```ts
export type UpdateScheduleOptions<I extends EngineJsonValue = EngineJsonValue> = {
	readonly spec?: ScheduleSpec;
	readonly workflow?: string;
	readonly version?: number | null;
	readonly input?: I;
	readonly concurrencyKey?: string | null;
	readonly overlap?: ScheduleOverlapPolicy;
	readonly misfire?: ScheduleMisfirePolicy;
	readonly paused?: boolean;
	readonly maxRuns?: number | null;
	readonly metadata?: Readonly<Record<string, EngineJsonValue>> | null;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`ScheduleMisfirePolicy`](schedules.md#symbol-schedulemisfirepolicy), [`ScheduleOverlapPolicy`](schedules.md#symbol-scheduleoverlappolicy), [`ScheduleSpec`](schedules.md#symbol-schedulespec).

## Symbol `assertScheduleId`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L289).

```ts
export declare function assertScheduleId(scheduleId: string): void;
```

## Symbol `nextScheduleRun`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L388).

```ts
export declare function nextScheduleRun(spec: ScheduleSpec, afterMs: number): number;
```

Referenced declarations: [`ScheduleSpec`](schedules.md#symbol-schedulespec).

## Symbol `parseCronExpression`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L218).

```ts
export declare function parseCronExpression(expression: string): ParsedCronExpression;
```

Referenced declarations: [`ParsedCronExpression`](schedules.md#symbol-parsedcronexpression).

## Symbol `snapshotScheduleFilter`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L326).

```ts
export declare function snapshotScheduleFilter({ workflow, paused }?: ListSchedulesOptions): ListSchedulesOptions;
```

Referenced declarations: [`ListSchedulesOptions`](schedules.md#symbol-listschedulesoptions).

## Symbol `validateScheduleOptions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L295).

```ts
export declare function validateScheduleOptions(options: CreateScheduleOptions | UpdateScheduleOptions): void;
```

Referenced declarations: [`CreateScheduleOptions`](schedules.md#symbol-createscheduleoptions), [`UpdateScheduleOptions`](schedules.md#symbol-updatescheduleoptions).

## Symbol `validateScheduleSpec`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedules.ts#L267).

```ts
export declare function validateScheduleSpec(spec: ScheduleSpec): void;
```

Referenced declarations: [`ScheduleSpec`](schedules.md#symbol-schedulespec).
