import { isRecord } from "@tome/spine/json";
import { isEngineKey } from "./run-record.ts";
import type { EngineJsonValue } from "./durable-engine.ts";

/** A fixed interval in milliseconds or a cron expression with an optional time zone. */
export type ScheduleSpec =
	| { readonly kind: "cron"; readonly expression: string; readonly timezone?: string }
	| { readonly kind: "interval"; readonly everyMs: number };

/** Choose what to do if a previous scheduled run is still active. */
export type ScheduleOverlapPolicy = "skip" | "allow" | "cancel_previous";
/** Skip missed occurrences or run once after a delay. */
export type ScheduleMisfirePolicy = "fire_once" | "skip";

/** Bind a recurring schedule to workflow input and choose limits and overlap behavior. */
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

/** Patch an existing schedule. Omitted fields keep their values. */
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

/** Filter schedules by workflow name or paused state. */
export type ListSchedulesOptions = {
	readonly paused?: boolean;
	readonly workflow?: string;
};

/** Effective schedule settings, run count and last and next execution times. */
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

/** What happened when the engine attempted to trigger a schedule. */
export type ScheduleTriggerResult = {
	readonly scheduleId: string;
	readonly scheduledFor: number;
	readonly action: "started" | "skipped_overlap" | "completed_cap";
	readonly runId?: string;
};

/** Validated fields used to compute future occurrences. */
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

const CRON_ALIASES: Readonly<Record<string, string>> = {
	"@yearly": "0 0 1 1 *",
	"@annually": "0 0 1 1 *",
	"@monthly": "0 0 1 * *",
	"@weekly": "0 0 * * 0",
	"@daily": "0 0 * * *",
	"@midnight": "0 0 * * *",
	"@hourly": "0 * * * *",
};

const MONTH_NAMES: Readonly<Record<string, number>> = {
	jan: 1,
	feb: 2,
	mar: 3,
	apr: 4,
	may: 5,
	jun: 6,
	jul: 7,
	aug: 8,
	sep: 9,
	oct: 10,
	nov: 11,
	dec: 12,
};

const WEEKDAY_NAMES: Readonly<Record<string, number>> = {
	sun: 0,
	mon: 1,
	tue: 2,
	wed: 3,
	thu: 4,
	fri: 5,
	sat: 6,
};

const WEEKDAY_SHORT_INDEX: Readonly<Record<string, number>> = {
	Sun: 0,
	Mon: 1,
	Tue: 2,
	Wed: 3,
	Thu: 4,
	Fri: 5,
	Sat: 6,
};

function parseFieldAtom(
	token: string,
	min: number,
	max: number,
	names?: Readonly<Record<string, number>>,
	normalizeSeven?: boolean,
): number {
	const trimmed = token.trim().toLowerCase();
	if (!trimmed) throw new RangeError("Empty cron field token");
	let value: number;
	const named = names && Object.hasOwn(names, trimmed) ? names[trimmed] : undefined;
	if (named !== undefined) {
		value = named;
	} else if (/^\d+$/.test(trimmed)) {
		value = Number(trimmed);
	} else {
		throw new RangeError(`Invalid cron value "${token}"`);
	}
	if (normalizeSeven && value === 7) return 0;
	if (!Number.isSafeInteger(value) || value < min || value > max) {
		throw new RangeError(`Cron value "${token}" is outside [${min}, ${max}]`);
	}
	return value;
}

function parseCronField(
	raw: string,
	min: number,
	max: number,
	names?: Readonly<Record<string, number>>,
	normalizeSeven?: boolean,
): { readonly values: Set<number>; readonly wildcard: boolean } {
	const field = raw.trim();
	if (!field) throw new RangeError("Empty cron field");
	const values = new Set<number>();
	const wildcard = field === "*";

	for (const part of field.split(",")) {
		const segment = part.trim();
		if (!segment) throw new RangeError(`Invalid empty list entry in cron field "${raw}"`);
		const slashParts = segment.split("/");
		if (slashParts.length > 2) throw new RangeError(`Invalid step syntax in cron field "${raw}"`);
		const [rangeText = "", stride] = slashParts;
		let step = 1;
		if (stride !== undefined) {
			const stepRaw = stride.trim();
			if (!/^\d+$/.test(stepRaw)) throw new RangeError(`Invalid step "${stepRaw}" in cron field "${raw}"`);
			step = Number(stepRaw);
			if (!Number.isSafeInteger(step) || step <= 0)
				throw new RangeError(`Cron step must be a positive safe integer in "${raw}"`);
		}

		if (rangeText === "*") {
			for (let v = min; v <= max; v += step) values.add(normalizeSeven && v === 7 ? 0 : v);
			continue;
		}

		if (rangeText.includes("-")) {
			const bounds = rangeText.split("-");
			if (bounds.length !== 2) throw new RangeError(`Invalid range "${rangeText}" in cron field "${raw}"`);
			const [startRaw = "", endRaw = ""] = bounds;
			const start = parseFieldAtom(startRaw, min, max, names, false);
			const end = parseFieldAtom(endRaw, min, max, names, false);
			if (start > end) throw new RangeError(`Reversed range "${rangeText}" in cron field "${raw}"`);
			for (let v = start; v <= end; v += step) values.add(normalizeSeven && v === 7 ? 0 : v);
			continue;
		}

		const single = parseFieldAtom(rangeText, min, max, names, normalizeSeven);
		if (stride !== undefined) {
			const upper = normalizeSeven ? 6 : max;
			for (let v = single; v <= upper; v += step) values.add(v);
		} else {
			values.add(single);
		}
	}

	if (values.size === 0) throw new RangeError(`Cron field "${raw}" matched no values`);
	return { values, wildcard };
}

/** Parse and validate the five fields of a cron schedule. */
export function parseCronExpression(expression: string): ParsedCronExpression {
	const trimmed = expression.trim();
	if (!trimmed) throw new RangeError("Cron expression must be non-empty");
	const alias = trimmed.toLowerCase();
	const expanded = Object.hasOwn(CRON_ALIASES, alias) ? (CRON_ALIASES[alias] ?? trimmed) : trimmed;
	const parts = expanded.split(/\s+/);
	const [minute, hour, day, month, weekday] = parts;
	if (parts.length !== 5 || !minute || !hour || !day || !month || !weekday) {
		throw new RangeError(`Cron expression must have 5 fields (minute hour dom month dow), got ${parts.length}`);
	}
	const minutes = parseCronField(minute, 0, 59);
	const hours = parseCronField(hour, 0, 23);
	const daysOfMonth = parseCronField(day, 1, 31);
	const months = parseCronField(month, 1, 12, MONTH_NAMES);
	const daysOfWeek = parseCronField(weekday, 0, 7, WEEKDAY_NAMES, true);
	return {
		expression: trimmed,
		minutes: minutes.values,
		hours: hours.values,
		daysOfMonth: daysOfMonth.values,
		months: months.values,
		daysOfWeek: daysOfWeek.values,
		dayOfMonthWildcard: daysOfMonth.wildcard,
		dayOfWeekWildcard: daysOfWeek.wildcard,
	};
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getTimezoneFormatter(timezone: string): Intl.DateTimeFormat {
	let fmt = formatterCache.get(timezone);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat("en-US", {
			timeZone: timezone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			weekday: "short",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
		if (formatterCache.size > 128) formatterCache.clear();
		formatterCache.set(timezone, fmt);
	}
	return fmt;
}

/** Check interval or cron configuration before saving the schedule. */
export function validateScheduleSpec(spec: ScheduleSpec): void {
	if (spec.kind === "interval") {
		if (!Number.isSafeInteger(spec.everyMs) || spec.everyMs < 1) {
			throw new RangeError(`Interval schedule everyMs must be a positive safe integer, got ${String(spec.everyMs)}`);
		}
		return;
	}
	if (spec.kind === "cron") {
		parseCronExpression(spec.expression);
		if (spec.timezone !== undefined) {
			try {
				getTimezoneFormatter(spec.timezone);
			} catch {
				throw new RangeError(`Invalid IANA timezone "${spec.timezone}"`);
			}
		}
		return;
	}
	throw new TypeError("Schedule spec must have kind 'cron' or 'interval'");
}

/** Guard schedule creation and lookup against IDs that change when encoded for storage. */
export function assertScheduleId(scheduleId: string): void {
	if (!isEngineKey(scheduleId) || !scheduleId.trim())
		throw new RangeError("Schedule ID must be non-blank Unicode text without NUL");
}

/** Validates the shared scheduling contract before an engine writes a definition or patch. */
export function validateScheduleOptions(options: CreateScheduleOptions | UpdateScheduleOptions): void {
	const creating = "scheduleId" in options;
	if (creating) {
		assertScheduleId(options.scheduleId);
		validateScheduleSpec(options.spec);
	} else if (options.spec !== undefined) {
		validateScheduleSpec(options.spec);
	}
	const { workflow, concurrencyKey, paused, metadata, overlap, misfire } = options;
	if ((creating || workflow !== undefined) && (!isEngineKey(workflow) || !workflow.trim()))
		throw new RangeError("Schedule workflow must be non-blank Unicode text without NUL");
	if (concurrencyKey !== undefined && (creating || concurrencyKey !== null) && !isEngineKey(concurrencyKey))
		throw new RangeError("Schedule concurrency key must be non-empty Unicode text without NUL");
	if (paused !== undefined && typeof paused !== "boolean") throw new TypeError("Schedule paused must be a boolean");
	if (metadata !== undefined && (creating || metadata !== null) && !isRecord(metadata))
		throw new TypeError("Schedule metadata must be an object");
	if (overlap !== undefined && overlap !== "skip" && overlap !== "allow" && overlap !== "cancel_previous") {
		throw new RangeError(`Invalid schedule overlap policy: ${String(overlap)}`);
	}
	if (misfire !== undefined && misfire !== "fire_once" && misfire !== "skip") {
		throw new RangeError(`Invalid schedule misfire policy: ${String(misfire)}`);
	}
	for (const field of ["version", "maxRuns"] as const) {
		const value = options[field];
		if (value === undefined || (!creating && value === null)) continue;
		if (value === null || !Number.isSafeInteger(value) || value < 1)
			throw new RangeError(`Schedule ${field} must be a positive safe integer, got ${String(value)}`);
	}
}

/** Capture only the fields used to select schedules, including filters provided by accessors. */
export function snapshotScheduleFilter({ workflow, paused }: ListSchedulesOptions = {}): ListSchedulesOptions {
	const filter = {
		...(workflow !== undefined && { workflow }),
		...(paused !== undefined && { paused }),
	};
	validateScheduleOptions(filter);
	return filter;
}

type ZonedParts = {
	readonly year: number;
	readonly month: number;
	readonly day: number;
	readonly weekday: number;
	readonly hour: number;
	readonly minute: number;
};

function readZonedParts(ms: number, timezone: string): ZonedParts {
	if (timezone === "UTC" || timezone === "Etc/UTC") {
		const date = new Date(ms);
		return {
			year: date.getUTCFullYear(),
			month: date.getUTCMonth() + 1,
			day: date.getUTCDate(),
			weekday: date.getUTCDay(),
			hour: date.getUTCHours(),
			minute: date.getUTCMinutes(),
		};
	}
	const parts = getTimezoneFormatter(timezone).formatToParts(new Date(ms));
	let year = 0;
	let month = 0;
	let day = 0;
	let weekday = 0;
	let hour = 0;
	let minute = 0;
	for (const part of parts) {
		if (part.type === "year") year = Number(part.value);
		else if (part.type === "month") month = Number(part.value);
		else if (part.type === "day") day = Number(part.value);
		else if (part.type === "weekday") weekday = WEEKDAY_SHORT_INDEX[part.value] ?? 0;
		else if (part.type === "hour") hour = Number(part.value) % 24;
		else if (part.type === "minute") minute = Number(part.value);
	}
	return { year, month, day, weekday, hour, minute };
}

function matchesDay(parsed: ParsedCronExpression, day: number, weekday: number): boolean {
	const domMatch = parsed.daysOfMonth.has(day);
	const dowMatch = parsed.daysOfWeek.has(weekday);
	if (parsed.dayOfMonthWildcard && parsed.dayOfWeekWildcard) return true;
	if (parsed.dayOfMonthWildcard) return dowMatch;
	if (parsed.dayOfWeekWildcard) return domMatch;
	return domMatch || dowMatch;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const MAX_CRON_SEARCH_YEARS = 8;

/** Compute the next epoch millisecond timestamp strictly greater than `afterMs` matching `spec`. */
export function nextScheduleRun(spec: ScheduleSpec, afterMs: number): number {
	validateScheduleSpec(spec);
	if (!Number.isFinite(afterMs)) {
		throw new RangeError(`afterMs must be a finite epoch timestamp, got ${String(afterMs)}`);
	}
	if (spec.kind === "interval") {
		const next = Math.trunc(afterMs) + spec.everyMs;
		if (!Number.isSafeInteger(next)) throw new RangeError("Next interval is outside the safe epoch range");
		return next;
	}
	const parsed = parseCronExpression(spec.expression);
	const timezone = spec.timezone ?? "UTC";
	const startParts = readZonedParts(afterMs, timezone);
	const sameStartWallClock = (parts: ZonedParts): boolean =>
		parts.year === startParts.year &&
		parts.month === startParts.month &&
		parts.day === startParts.day &&
		parts.hour === startParts.hour &&
		parts.minute === startParts.minute;
	const start = Math.floor(afterMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
	const deadline = start + MAX_CRON_SEARCH_YEARS * 366 * 24 * HOUR_MS;

	let cursor = start;
	while (cursor <= deadline) {
		const parts = readZonedParts(cursor, timezone);
		const validMonth = parsed.months.has(parts.month);
		if (!validMonth && parts.day < 27) {
			cursor += (27 - parts.day) * 24 * HOUR_MS;
			continue;
		}
		if (!validMonth || !matchesDay(parsed, parts.day, parts.weekday)) {
			const advanceMs =
				parts.hour >= 21 ? (60 - parts.minute) * MINUTE_MS : (21 - parts.hour) * HOUR_MS - parts.minute * MINUTE_MS;
			cursor += Math.max(MINUTE_MS, advanceMs);
			continue;
		}
		if (!parsed.hours.has(parts.hour)) {
			cursor += (60 - parts.minute) * MINUTE_MS;
			continue;
		}
		if (!parsed.minutes.has(parts.minute) || sameStartWallClock(parts)) {
			cursor += MINUTE_MS;
			continue;
		}
		return cursor;
	}
	throw new RangeError(
		`Cron expression "${spec.expression}" has no matching date within ${MAX_CRON_SEARCH_YEARS} years`,
	);
}
