import { isRecord, parseJson } from "@tome/kit/json";
import type { StartRunOptions } from "./durable-engine.ts";
import { storedInteger } from "./persisted-records.ts";
import {
	nextScheduleRun,
	validateScheduleOptions,
	validateScheduleSpec,
	type CreateScheduleOptions,
	type ScheduleRecord,
	type UpdateScheduleOptions,
} from "./schedules.ts";

/** A timer reuses its occurrence ID. Supply a fresh nonce for each manual trigger. */
export function scheduleRunOptions(
	record: ScheduleRecord,
	scheduledFor: number,
	manualNonce?: string,
): StartRunOptions {
	return {
		runId:
			manualNonce === undefined
				? `sched:${record.scheduleId}:${scheduledFor}`
				: `sched:${record.scheduleId}:manual:${scheduledFor}:${manualNonce}`,
		workflow: record.workflow,
		...(record.version === undefined ? {} : { version: record.version }),
		...(record.concurrencyKey === undefined ? {} : { concurrencyKey: record.concurrencyKey }),
		input: record.input,
	};
}

/** Turn a validated schedule snapshot into its first stored record, using the engine clock. */
export function createScheduleRecord(options: CreateScheduleOptions, now: number): ScheduleRecord {
	const paused = options.paused === true;
	return {
		scheduleId: options.scheduleId.trim(),
		spec: options.spec,
		workflow: options.workflow,
		...(options.version === undefined ? {} : { version: options.version }),
		input: options.input,
		...(options.concurrencyKey === undefined ? {} : { concurrencyKey: options.concurrencyKey }),
		overlap: options.overlap ?? "skip",
		misfire: options.misfire ?? "fire_once",
		paused,
		...(paused ? {} : { nextRunAt: nextScheduleRun(options.spec, now) }),
		runCount: 0,
		...(options.maxRuns === undefined ? {} : { maxRuns: options.maxRuns }),
		...(options.metadata === undefined ? {} : { metadata: options.metadata }),
		createdAt: now,
		updatedAt: now,
	};
}

/** Apply a validated patch without delaying the next run on an unrelated edit. */
export function updateScheduleRecord(
	current: ScheduleRecord,
	patch: UpdateScheduleOptions,
	now: number,
): ScheduleRecord {
	const {
		spec = current.spec,
		workflow = current.workflow,
		input = current.input,
		version = current.version,
		concurrencyKey = current.concurrencyKey,
		metadata = current.metadata,
		overlap = current.overlap,
		misfire = current.misfire,
		maxRuns = current.maxRuns,
	} = patch;
	const paused = (maxRuns != null && current.runCount >= maxRuns) || (patch.paused ?? current.paused);
	const keepDue = patch.spec === undefined && !current.paused;
	return {
		scheduleId: current.scheduleId,
		spec,
		workflow,
		...(version == null ? {} : { version }),
		input,
		...(concurrencyKey == null ? {} : { concurrencyKey }),
		overlap,
		misfire,
		paused,
		...(paused
			? {}
			: { nextRunAt: keepDue && current.nextRunAt !== undefined ? current.nextRunAt : nextScheduleRun(spec, now) }),
		...(current.lastRunAt === undefined ? {} : { lastRunAt: current.lastRunAt }),
		...(current.lastRunId === undefined ? {} : { lastRunId: current.lastRunId }),
		runCount: current.runCount,
		...(maxRuns == null ? {} : { maxRuns }),
		...(metadata == null ? {} : { metadata }),
		createdAt: current.createdAt,
		updatedAt: now,
	};
}

/** SQL values in the shared column order, excluding identity, execution history and timestamps. */
export function scheduleWriteValues(record: ScheduleRecord): (string | number | null)[] {
	return [
		JSON.stringify(record.spec),
		record.workflow,
		record.version ?? null,
		JSON.stringify(record.input),
		record.concurrencyKey ?? null,
		record.overlap,
		record.misfire,
		record.paused ? 1 : 0,
		record.nextRunAt ?? null,
		record.maxRuns ?? null,
		record.metadata === undefined ? null : JSON.stringify(record.metadata),
	];
}

/** Values for the schedule row committed together with a successful run admission.
 * Supply due only for a timer. A manual run leaves the next timer and pause state alone until the cap.
 */
export function scheduleRunValues(
	record: ScheduleRecord,
	runId: string,
	now: number,
	due?: { scheduledFor: number; following: number },
): [
	lastRunAt: number,
	lastRunId: string,
	runCount: number,
	paused: number,
	nextRunAt: number | null,
	updatedAt: number,
	scheduleId: string,
] {
	const count = record.runCount + 1;
	const capped = record.maxRuns !== undefined && count >= record.maxRuns;
	const next = due?.following ?? record.nextRunAt ?? null;
	return [
		due?.scheduledFor ?? now,
		runId,
		count,
		Number(capped || record.paused),
		capped ? null : next,
		now,
		record.scheduleId,
	];
}

/** A schedule row before converting the driver's integer representation. */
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

/** Validate an interval or cron expression before computing a wake-up. */
export function decodeScheduleSpec(text: string): ScheduleRecord["spec"] {
	const value = parseJson(text);
	if (isRecord(value)) {
		const { kind, expression, timezone, everyMs } = value;
		if (kind === "interval" && typeof everyMs === "number") {
			validateScheduleSpec({ kind, everyMs });
			return { kind, everyMs };
		}
		if (
			kind === "cron" &&
			typeof expression === "string" &&
			(timezone === undefined || typeof timezone === "string")
		) {
			const spec: ScheduleRecord["spec"] = { kind, expression, ...(timezone === undefined ? {} : { timezone }) };
			validateScheduleSpec(spec);
			return spec;
		}
	}
	throw new TypeError("Invalid schedule specification");
}

function decodeMetadata(text: string) {
	const value = parseJson(text);
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid schedule metadata");
	return value;
}

/** Read schedule records from SQL engines, including drivers that return integers as text. */
export function decodeScheduleRecord(row: ScheduleRow<number | string | bigint>): ScheduleRecord {
	const version = row.version === null ? null : storedInteger(row.version);
	const maxRuns = row.max_runs === null ? null : storedInteger(row.max_runs);
	validateScheduleOptions({ version, maxRuns });
	const paused = storedInteger(row.paused);
	if (paused !== 0 && paused !== 1) throw new TypeError("Invalid schedule paused flag");
	const runCount = storedInteger(row.run_count);
	if (runCount < 0) throw new RangeError("Invalid schedule run count");
	return {
		scheduleId: row.schedule_id,
		spec: decodeScheduleSpec(row.spec_json),
		workflow: row.workflow,
		...(version === null ? {} : { version }),
		input: parseJson(row.input_json),
		...(row.concurrency_key === null ? {} : { concurrencyKey: row.concurrency_key }),
		overlap: row.overlap,
		misfire: row.misfire,
		paused: paused === 1,
		...(row.next_run_at === null ? {} : { nextRunAt: storedInteger(row.next_run_at) }),
		...(row.last_run_at === null ? {} : { lastRunAt: storedInteger(row.last_run_at) }),
		...(row.last_run_id === null ? {} : { lastRunId: row.last_run_id }),
		runCount,
		...(maxRuns === null ? {} : { maxRuns }),
		...(row.metadata_json === null ? {} : { metadata: decodeMetadata(row.metadata_json) }),
		createdAt: storedInteger(row.created_at),
		updatedAt: storedInteger(row.updated_at),
	};
}
