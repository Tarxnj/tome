# packages/core/src/engine/schedule-record.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/schedule-record.ts`](../../../../../packages/core/src/engine/schedule-record.ts).

## Symbol `ScheduleRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L144).

```ts
export type ScheduleRow<N extends number | string | bigint = number> = {
	schedule_id: string;
	spec_json: string;
	workflow: string;
	version: N | null;
	input_json: string;
	concurrency_key: string | null;
	overlap: ScheduleRecord["overlap"];
	misfire: ScheduleRecord["misfire"];
	paused: N;
	next_run_at: N | null;
	last_run_at: N | null;
	last_run_id: string | null;
	run_count: N;
	max_runs: N | null;
	metadata_json: string | null;
	created_at: N;
	updated_at: N;
};
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `createScheduleRecord`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L32).

```ts
export declare function createScheduleRecord(options: CreateScheduleOptions, now: number): ScheduleRecord;
```

Referenced declarations: [`CreateScheduleOptions`](schedules.md#symbol-createscheduleoptions), [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `decodeScheduleRecord`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L193).

```ts
export declare function decodeScheduleRecord(row: ScheduleRow<number | string | bigint>): ScheduleRecord;
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`ScheduleRow`](schedule-record.md#symbol-schedulerow).

## Symbol `decodeScheduleSpec`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L165).

```ts
export declare function decodeScheduleSpec(text: string): ScheduleRecord["spec"];
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `scheduleRunOptions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L14).

```ts
export declare function scheduleRunOptions(record: ScheduleRecord, scheduledFor: number, manualNonce?: string): StartRunOptions;
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`StartRunOptions`](durable-engine.md#symbol-startrunoptions).

## Symbol `scheduleRunValues`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L115).

```ts
export declare function scheduleRunValues(record: ScheduleRecord, runId: string, now: number, due?: {
	scheduledFor: number;
	following: number;
}): [
	lastRunAt: number,
	lastRunId: string,
	runCount: number,
	paused: number,
	nextRunAt: number | null,
	updatedAt: number,
	scheduleId: string
];
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `scheduleWriteValues`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L96).

```ts
export declare function scheduleWriteValues(record: ScheduleRecord): (string | number | null)[];
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `updateScheduleRecord`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L54).

```ts
export declare function updateScheduleRecord(current: ScheduleRecord, patch: UpdateScheduleOptions, now: number): ScheduleRecord;
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`UpdateScheduleOptions`](schedules.md#symbol-updatescheduleoptions).
