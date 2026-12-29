import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { checkRetriedSchedule } from "../../../test/retry-transaction.ts";

const prefix = "receipts_";
const request = {
	scheduleId: "daily",
	workflow: "report",
	input: null,
	spec: { kind: "interval", everyMs: 1000 },
} as const;
const refuse = `CREATE TRIGGER refuse BEFORE UPDATE ON ${prefix}schedules BEGIN SELECT RAISE(IGNORE); END`;

async function open(path = ":memory:") {
	const db = await openNodeSqliteDatabase(path);
	let now = 0;
	const errors: unknown[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		prefix,
		hostTimers: false,
		now: () => now,
		onError: (error) => errors.push(error),
		ownsDb: true,
	});
	engine.register({ workflows: [{ name: request.workflow, run: async () => "finished" }], activities: {} });
	return { db, engine, errors, clock: (value: number) => (now = value) };
}

it("discards a rolled-back schedule cancellation before retry", async () => {
	const { db, engine } = await open();
	try {
		await checkRetriedSchedule(db, engine);
	} finally {
		await engine.close();
	}
});

it("rejects suppressed schedule creation without breaking existing retries", async () => {
	const { db, engine } = await open();
	try {
		const saved = await engine.createSchedule({ ...request, scheduleId: "existing" });
		await db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON ${prefix}schedules BEGIN SELECT RAISE(IGNORE); END`);
		expect(await engine.createSchedule({ ...request, scheduleId: "existing", input: "changed" })).toEqual(saved);
		await expect(engine.createSchedule(request)).rejects.toThrow(/schedule/i);
		expect(await engine.getSchedule(request.scheduleId)).toBeUndefined();
		expect(await engine.listSchedules()).toEqual([saved]);
		await db.exec("DROP TRIGGER refuse");
		const created = await engine.createSchedule(request);
		expect(await engine.createSchedule({ ...request, input: "changed" })).toEqual(created);
	} finally {
		await engine.close();
	}
});

it.each(["update", "resume"] as const)(
	"rejects a suppressed schedule %s and retries after reopening",
	async (action) => {
		const directory = await mkdtemp(join(tmpdir(), "tome-schedule-receipts-"));
		const path = join(directory, "state.sqlite");
		let fixture = await open(path);
		try {
			const saved = await fixture.engine.createSchedule({ ...request, paused: true });
			await fixture.db.exec(refuse);
			const update = () =>
				action === "update"
					? fixture.engine.updateSchedule(request.scheduleId, { paused: false, input: "updated" })
					: fixture.engine.resumeSchedule(request.scheduleId);
			await expect(update()).rejects.toThrow(/schedule/i);
			expect(await fixture.engine.getSchedule(request.scheduleId)).toEqual(saved);
			await fixture.engine.close();
			fixture = await open(path);
			expect(await fixture.engine.getSchedule(request.scheduleId)).toEqual(saved);
			await fixture.db.exec("DROP TRIGGER refuse");
			expect(await update()).toBeTruthy();
			expect(await fixture.engine.getSchedule(request.scheduleId)).toMatchObject({ paused: false, nextRunAt: 1000 });
			if (action === "update") expect((await fixture.engine.getSchedule(request.scheduleId))?.input).toBe("updated");
			expect(await fixture.engine.listRunRecords()).toEqual([]);
		} finally {
			await fixture.engine.close();
			await rm(directory, { recursive: true, force: true });
		}
	},
);

it.each(["start", "cap"] as const)("rolls back a manual occurrence when its %s receipt is suppressed", async (mode) => {
	const { db, engine } = await open();
	try {
		await engine.createSchedule({ ...request, maxRuns: 1 });
		if (mode === "cap") await db.run(`UPDATE ${prefix}schedules SET run_count=1`);
		const saved = await engine.getSchedule(request.scheduleId);
		await db.exec(refuse);
		await expect(engine.triggerSchedule(request.scheduleId)).rejects.toThrow(/schedule/i);
		expect(await engine.getSchedule(request.scheduleId)).toEqual(saved);
		expect(await engine.listRunRecords()).toEqual([]);
		await db.exec("DROP TRIGGER refuse");
		expect(await engine.triggerSchedule(request.scheduleId)).toMatchObject({
			action: mode === "cap" ? "completed_cap" : "started",
		});
		expect(await engine.getSchedule(request.scheduleId)).toMatchObject({ paused: true, runCount: 1 });
		expect(await engine.listRunRecords()).toHaveLength(mode === "cap" ? 0 : 1);
	} finally {
		await engine.close();
	}
});

it.each(["start", "cap", "misfire", "overlap"] as const)(
	"keeps an automatic %s occurrence recoverable when its schedule write is suppressed",
	async (mode) => {
		const { db, engine, clock, errors } = await open();
		try {
			await engine.createSchedule({ ...request, ...(mode === "cap" && { maxRuns: 1 }), misfire: "skip" });
			if (mode === "cap") await db.run(`UPDATE ${prefix}schedules SET run_count=1`);
			if (mode === "overlap") await engine.triggerSchedule(request.scheduleId);
			const saved = await engine.getSchedule(request.scheduleId);
			const runs = await engine.listRunRecords();
			await db.exec(refuse);
			clock(mode === "misfire" ? 5000 : 1000);
			await engine.drive();
			expect(errors).toHaveLength(1);
			expect(String(errors[0])).toMatch(/schedule/i);
			expect(await engine.getSchedule(request.scheduleId)).toEqual(saved);
			expect(await engine.listRunRecords()).toEqual(runs);
			await db.exec("DROP TRIGGER refuse");
			await engine.drive();
			expect(errors).toHaveLength(1);
			const repaired = await engine.getSchedule(request.scheduleId);
			expect(repaired).toMatchObject({
				runCount: mode === "misfire" ? 0 : 1,
				paused: mode === "cap",
			});
			if (mode !== "cap") expect(repaired?.nextRunAt).toBe(mode === "misfire" ? 6000 : 2000);
			expect(await engine.listRunRecords()).toHaveLength(mode === "start" || mode === "overlap" ? 1 : 0);
		} finally {
			await engine.close();
		}
	},
);

it.each(["pause", "delete"] as const)("does not acknowledge a suppressed schedule %s", async (action) => {
	const { db, engine } = await open();
	try {
		const saved = await engine.createSchedule(request);
		await db.exec(
			`CREATE TRIGGER refuse BEFORE ${action === "pause" ? "UPDATE" : "DELETE"} ON ${prefix}schedules BEGIN SELECT RAISE(IGNORE); END`,
		);
		const change = () =>
			action === "pause" ? engine.pauseSchedule(request.scheduleId) : engine.deleteSchedule(request.scheduleId);
		expect(await change()).toBe(false);
		expect(await engine.getSchedule(request.scheduleId)).toEqual(saved);
		await db.exec("DROP TRIGGER refuse");
		expect(await change()).toBe(true);
		expect(await change()).toBe(false);
	} finally {
		await engine.close();
	}
});
