# packages/core/src/engine/schedule-record.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/schedule-record.ts`](../../../../../packages/core/src/engine/schedule-record.ts).

## Symbol `ScheduleRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L92).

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

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L11).

```ts
export declare function createScheduleRecord(options: CreateScheduleOptions, now: number): ScheduleRecord;
```

Referenced declarations: [`CreateScheduleOptions`](schedules.md#symbol-createscheduleoptions), [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `decodeScheduleRecord`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L141).

```ts
export declare function decodeScheduleRecord(row: ScheduleRow<number | string | bigint>): ScheduleRecord;
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`ScheduleRow`](schedule-record.md#symbol-schedulerow).

## Symbol `decodeScheduleSpec`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L113).

```ts
export declare function decodeScheduleSpec(text: string): ScheduleRecord["spec"];
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `scheduleWriteValues`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L75).

```ts
export declare function scheduleWriteValues(record: ScheduleRecord): (string | number | null)[];
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord).

## Symbol `updateScheduleRecord`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/schedule-record.ts#L33).

```ts
export declare function updateScheduleRecord(current: ScheduleRecord, patch: UpdateScheduleOptions, now: number): ScheduleRecord;
```

Referenced declarations: [`ScheduleRecord`](schedules.md#symbol-schedulerecord), [`UpdateScheduleOptions`](schedules.md#symbol-updatescheduleoptions).
