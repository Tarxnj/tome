import { isRecord, parseJson } from "@tome/spine/json";
import {
	nextScheduleRun,
	validateScheduleSpec,
	type CreateScheduleOptions,
	type ScheduleRecord,
	type UpdateScheduleOptions,
} from "./schedules.ts";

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
	return {
		scheduleId: row.schedule_id,
		spec: decodeScheduleSpec(row.spec_json),
		workflow: row.workflow,
		...(row.version === null ? {} : { version: Number(row.version) }),
		input: parseJson(row.input_json),
		...(row.concurrency_key === null ? {} : { concurrencyKey: row.concurrency_key }),
		overlap: row.overlap,
		misfire: row.misfire,
		paused: Number(row.paused) === 1,
		...(row.next_run_at === null ? {} : { nextRunAt: Number(row.next_run_at) }),
		...(row.last_run_at === null ? {} : { lastRunAt: Number(row.last_run_at) }),
		...(row.last_run_id === null ? {} : { lastRunId: row.last_run_id }),
		runCount: Number(row.run_count),
		...(row.max_runs === null ? {} : { maxRuns: Number(row.max_runs) }),
		...(row.metadata_json === null ? {} : { metadata: decodeMetadata(row.metadata_json) }),
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}
