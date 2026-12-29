import { createScheduleRecord, scheduleRunOptions, scheduleRunValues, updateScheduleRecord } from "@tome/core/engine";
import { snapshotScheduleOptions } from "@tome/core";
import { describe, expect, it } from "vitest";
import { nextScheduleRun, parseCronExpression, validateScheduleSpec } from "../src/engine/schedules.ts";

it("keeps explicit nulls in schedules and rejects missing or non-JSON inputs", () => {
	const definition = { scheduleId: "daily", workflow: "report", spec: { kind: "interval" as const, everyMs: 250 } };
	expect(() => snapshotScheduleOptions(definition)).toThrow("Schedule input");
	expect(() => snapshotScheduleOptions({ ...definition, input: NaN })).toThrow(/strict JSON/);
	expect(snapshotScheduleOptions({ ...definition, input: null })).toEqual({ ...definition, input: null });
	expect(
		snapshotScheduleOptions(
			Object.defineProperty({ metadata: null, input: null }, "version", { enumerable: true, value: undefined }),
		),
	).toStrictEqual({
		metadata: null,
		input: null,
	});
});

describe("Cron expression parser and nextScheduleRun", () => {
	it("parses standard 5-field cron expressions, ranges, steps, lists, names, and aliases", () => {
		const parsed = parseCronExpression("*/15 9-17 1,15 JAN-MAR MON-FRI");
		expect([...parsed.minutes]).toEqual([0, 15, 30, 45]);
		expect([...parsed.hours]).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
		expect([...parsed.daysOfMonth]).toEqual([1, 15]);
		expect([...parsed.months]).toEqual([1, 2, 3]);
		expect([...parsed.daysOfWeek]).toEqual([1, 2, 3, 4, 5]);

		const sundaySeven = parseCronExpression("0 0 * * 7");
		expect([...sundaySeven.daysOfWeek]).toEqual([0]);

		const daily = parseCronExpression("@daily");
		expect([...daily.minutes]).toEqual([0]);
		expect([...daily.hours]).toEqual([0]);
		expect(daily.dayOfMonthWildcard).toBe(true);
		expect(daily.dayOfWeekWildcard).toBe(true);
	});

	it("rejects malformed cron expressions, invalid intervals, and unknown timezones", () => {
		expect(() => parseCronExpression("")).toThrow(RangeError);
		expect(() => parseCronExpression("* * *")).toThrow(RangeError);
		expect(() => parseCronExpression("60 * * * *")).toThrow(RangeError);
		expect(() => parseCronExpression("*/0 * * * *")).toThrow(RangeError);
		expect(() => parseCronExpression("10-5 * * * *")).toThrow(RangeError);
		for (const field of ["1,,3", "1-", "1-2-3", "*/2/3", "*/no"])
			expect(() => parseCronExpression(`${field} * * * *`)).toThrow(RangeError);
		expect(() => validateScheduleSpec({ kind: "interval", everyMs: 0 })).toThrow(RangeError);
		expect(() => validateScheduleSpec({ kind: "interval", everyMs: -10 })).toThrow(RangeError);
		expect(() =>
			validateScheduleSpec({ kind: "cron", expression: "0 9 * * *", timezone: "Mars/Olympus_Mons" }),
		).toThrow(RangeError);
	});

	it("keeps recurring slots in local order when the clock moves back", () => {
		const spec = { kind: "cron", expression: "0,30 1 * * *", timezone: "America/New_York" } as const;
		const first = Date.UTC(2026, 10, 1, 5);
		const second = nextScheduleRun(spec, first);
		expect(second).toBe(Date.UTC(2026, 10, 1, 5, 30));
		const followingDay = Date.UTC(2026, 10, 2, 6);
		expect(nextScheduleRun(spec, second)).toBe(followingDay);
		expect(nextScheduleRun(spec, second + 120_000)).toBe(followingDay);
	});

	it("computes exact next run in UTC, half-hour offsets, and across leap-year and month skips", () => {
		const base = Date.UTC(2026, 0, 15, 8, 30, 12);
		expect(nextScheduleRun({ kind: "cron", expression: "0 9 * * *" }, base)).toBe(Date.UTC(2026, 0, 15, 9, 0, 0));
		expect(nextScheduleRun({ kind: "cron", expression: "30 8 * * *" }, base)).toBe(Date.UTC(2026, 0, 16, 8, 30, 0));

		expect(nextScheduleRun({ kind: "cron", expression: "0 0 1 12 *" }, Date.UTC(2026, 0, 27, 23, 30, 0))).toBe(
			Date.UTC(2026, 11, 1, 0, 0, 0),
		);

		expect(nextScheduleRun({ kind: "cron", expression: "0 12 29 2 *" }, Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(
			Date.UTC(2028, 1, 29, 12, 0, 0),
		);

		const istNext = nextScheduleRun(
			{ kind: "cron", expression: "0 0 * * *", timezone: "Asia/Kolkata" },
			Date.UTC(2026, 5, 10, 18, 0, 0),
		);
		expect(istNext).toBe(Date.UTC(2026, 5, 10, 18, 30, 0));

		const dstNext = nextScheduleRun(
			{ kind: "cron", expression: "30 3 * * *", timezone: "America/New_York" },
			Date.UTC(2026, 2, 8, 5, 0, 0),
		);
		expect(dstNext).toBe(Date.UTC(2026, 2, 8, 7, 30, 0));

		const dstFallBackFirst = Date.UTC(2026, 10, 1, 5, 30, 0);
		const dstFallBackNext = nextScheduleRun(
			{ kind: "cron", expression: "30 1 * * *", timezone: "America/New_York" },
			dstFallBackFirst,
		);
		expect(dstFallBackNext).toBe(Date.UTC(2026, 10, 2, 6, 30, 0));

		expect(nextScheduleRun({ kind: "interval", everyMs: 5_000 }, 10_000)).toBe(15_000);
	});
});

it("preserves the scheduled time on manual runs and clears it at the limit", () => {
	const schedule = createScheduleRecord(
		{ scheduleId: "hourly", workflow: "report", spec: { kind: "interval", everyMs: 60 }, input: null },
		0,
	);
	expect(scheduleRunValues(schedule, "manual", 10)).toEqual([10, "manual", 1, 0, 60, 10, "hourly"]);
	const paused = updateScheduleRecord(schedule, { paused: true }, 15);
	expect(scheduleRunValues(paused, "once", 20)).toEqual([20, "once", 1, 1, null, 20, "hourly"]);
	const due = { scheduledFor: 60, following: 125 };
	expect(scheduleRunValues(schedule, "late", 65, due)).toEqual([60, "late", 1, 0, 125, 65, "hourly"]);
	expect(scheduleRunValues({ ...schedule, maxRuns: 2, runCount: 1 }, "last", 65, due)).toEqual([
		60,
		"last",
		2,
		1,
		null,
		65,
		"hourly",
	]);
});

it("applies the run limit, keeps the previous fire and distinguishes clearing from omission", () => {
	const start = createScheduleRecord(
		{
			scheduleId: " weekly ",
			workflow: "report",
			spec: { kind: "interval", everyMs: 60 },
			version: 7,
			metadata: { area: "ops" },
			concurrencyKey: "one",
			input: "source",
		},
		200,
	);
	const fired = { ...start, lastRunAt: 225, lastRunId: "manual", runCount: 1 };
	expect(scheduleRunOptions(start, 225, "one")).toStrictEqual({
		runId: "sched:weekly:manual:225:one",
		workflow: "report",
		version: 7,
		concurrencyKey: "one",
		input: "source",
	});
	const edited = updateScheduleRecord(fired, { input: null }, 240);
	expect(edited).toStrictEqual({ ...fired, scheduleId: "weekly", input: null, nextRunAt: 260, updatedAt: 240 });
	const capped = updateScheduleRecord(edited, { maxRuns: 1, paused: false }, 250);
	expect(capped.paused).toBe(true);
	expect(capped).not.toHaveProperty("nextRunAt");
	const resumed = updateScheduleRecord(
		capped,
		{
			paused: false,
			maxRuns: null,
			version: null,
			metadata: null,
			concurrencyKey: null,
		},
		300,
	);
	expect(resumed).toStrictEqual({
		scheduleId: "weekly",
		createdAt: 200,
		updatedAt: 300,
		input: null,
		workflow: "report",
		spec: start.spec,
		lastRunAt: 225,
		lastRunId: "manual",
		runCount: 1,
		paused: false,
		nextRunAt: 360,
		misfire: "fire_once",
		overlap: "skip",
	});
	expect(start.metadata).toEqual({ area: "ops" });
	expect(scheduleRunOptions(resumed, 360)).toStrictEqual({
		runId: "sched:weekly:360",
		workflow: "report",
		input: null,
	});
});

it("rejects a cron stride or a next interval that cannot be represented exactly", () => {
	expect(() => parseCronExpression("*/9007199254740993 * * * *")).toThrow(RangeError);
	expect(() => nextScheduleRun({ kind: "interval", everyMs: 1 }, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
});

it("steps from a fixed offset and accepts either explicit day restriction", () => {
	const parsed = parseCronExpression("5/20 9 1 * MON/2");
	expect([...parsed.minutes]).toEqual([5, 25, 45]);
	expect([...parsed.daysOfWeek]).toEqual([1, 3, 5]);
	const spec = { kind: "cron", expression: "0 9 1 * MON" } as const;
	expect(nextScheduleRun(spec, Date.UTC(2026, 0, 1, 9))).toBe(Date.UTC(2026, 0, 5, 9));
	expect(nextScheduleRun(spec, Date.UTC(2026, 0, 26, 9))).toBe(Date.UTC(2026, 1, 1, 9));
});

it("runs on weekends across the numeric Sunday alias", () => {
	const spec = { kind: "cron", expression: "0 9 * * 6-7" } as const;
	expect(nextScheduleRun(spec, Date.UTC(2026, 0, 3, 9))).toBe(Date.UTC(2026, 0, 4, 9));
	expect(nextScheduleRun(spec, Date.UTC(2026, 0, 4, 9))).toBe(Date.UTC(2026, 0, 10, 9));
});

it("normalizes a single Sunday alias before applying its weekday stride", () => {
	for (const weekday of ["7/2", "0/2", "SUN/2"]) {
		const spec = { kind: "cron", expression: `0 9 * * ${weekday}` } as const;
		expect([...parseCronExpression(spec.expression).daysOfWeek]).toEqual([0, 2, 4, 6]);
		expect(nextScheduleRun(spec, Date.UTC(2026, 0, 4, 9))).toBe(Date.UTC(2026, 0, 6, 9));
	}
});

it("rejects an invalid date, timestamp, month or schedule kind", () => {
	expect(() => parseCronExpression("0 0 * FEBR MON")).toThrow(RangeError);
	expect(() => Reflect.apply(validateScheduleSpec, undefined, [{ kind: "daily" }])).toThrow(TypeError);
	expect(() => nextScheduleRun({ kind: "interval", everyMs: 1 }, NaN)).toThrow(RangeError);
	expect(() => nextScheduleRun({ kind: "cron", expression: "0 0 31 2 *" }, 0)).toThrow(/no matching date/);
});

it("refuses schedules that cannot start the requested workflow", () => {
	const definition = {
		scheduleId: "daily",
		spec: { kind: "interval", everyMs: 1000 },
		workflow: "report",
		input: null,
	} as const;
	for (const invalid of ["", "\ud800", "a\0b"]) {
		expect.soft(() => snapshotScheduleOptions({ ...definition, workflow: invalid })).toThrow(/workflow/i);
		expect.soft(() => snapshotScheduleOptions({ ...definition, concurrencyKey: invalid })).toThrow(/concurrency/i);
		expect.soft(() => snapshotScheduleOptions({ concurrencyKey: invalid })).toThrow(/concurrency/i);
	}
	for (const version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
		expect.soft(() => snapshotScheduleOptions({ ...definition, version })).toThrow(/version/i);
		expect.soft(() => snapshotScheduleOptions({ version })).toThrow(/version/i);
	}
	for (const patch of [{ paused: "false" }, { metadata: [] }]) {
		expect.soft(() => Reflect.apply(snapshotScheduleOptions, undefined, [patch])).toThrow(/schedule/i);
	}
	const clear = { version: null, concurrencyKey: null, metadata: null };
	expect(snapshotScheduleOptions(clear)).toEqual(clear);
});

it("keeps weekday aliases and local time stable after cycling through many time zones", () => {
	const spec = { kind: "cron", expression: "5 8 * * MON", timezone: "America/Los_Angeles" } as const;
	const start = Date.UTC(2025, 0, 5);
	const expected = Date.UTC(2025, 0, 6, 16, 5);
	expect(nextScheduleRun(spec, start)).toBe(expected);
	for (const timezone of Intl.supportedValuesOf("timeZone").slice(0, 135)) {
		validateScheduleSpec({ ...spec, timezone });
	}
	expect(nextScheduleRun(spec, start)).toBe(expected);
	expect(() => parseCronExpression("constructor")).toThrow("5 fields");
});
