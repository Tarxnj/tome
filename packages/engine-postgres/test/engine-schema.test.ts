import { expect, it } from "vitest";
import { applyPostgresMigrations, PostgresDurableEngine, postgresEngineMigrations } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const workflow = "report";
const version = 2 ** 31;
const latest = Number.MAX_SAFE_INTEGER;
const definitions = {
	workflows: [version, latest].map((v) => ({ name: workflow, version: v, run: async () => v })),
	activities: {},
};

it("executes the selected large workflow version after migration and restart", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const runId = "upgrade";
		try {
			queue.register(definitions);
			await queue.startRun({ runId, workflow, version, input: null });
			expect((await queue.getRunRecord(runId))?.version).toBe(version);
			expect(await queue.migrateRun(runId, { toVersion: latest, migrate: () => ({}) })).toBe(true);
		} finally {
			await queue.close();
		}

		const worker = await PostgresDurableEngine.open(db);
		try {
			worker.register(definitions);
			expect(await worker.waitForRun(runId, AbortSignal.timeout(4000))).toEqual({
				status: "completed",
				value: latest,
			});
			expect((await worker.getRunRecord(runId))?.version).toBe(latest);
		} finally {
			await worker.close();
		}
	});
});

it("accepts the largest safe run limit and clears it on request", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { worker: false });
		try {
			const schedule = await engine.createSchedule({
				scheduleId: "daily",
				workflow,
				spec: { kind: "interval", everyMs: 1000 },
				input: null,
				maxRuns: Number.MAX_SAFE_INTEGER,
			});
			expect(schedule.maxRuns).toBe(Number.MAX_SAFE_INTEGER);
			await engine.updateSchedule(schedule.scheduleId, { maxRuns: null });
			expect(await engine.getSchedule(schedule.scheduleId)).not.toHaveProperty("maxRuns");
		} finally {
			await engine.close();
		}
	});
});

it("upgrades an existing schedule and stops at a run limit above the old integer range", async () => {
	await withDatabase(async (db) => {
		const prefix = "legacy_";
		await applyPostgresMigrations(db, "legacy_schema", postgresEngineMigrations(prefix).slice(0, 2));
		await db.exec(`INSERT INTO legacy_runs
			(run_id, workflow, version, input_json, status, output_json, created_at, updated_at)
			VALUES ('previous', 'report', 1, '42', 'completed', '7', 1, 2)`);
		await db.exec(`INSERT INTO legacy_schedules
			(schedule_id, spec_json, workflow, version, input_json, overlap, misfire,
			 last_run_id, next_run_at, run_count, created_at, updated_at)
			VALUES ('daily', '{"kind":"interval","everyMs":1000}', 'report', 1, '42', 'skip', 'fire_once',
			 'previous', 1001, 2147483647, 1, 2)`);

		const queue = await PostgresDurableEngine.open(db, { prefix, worker: false });
		const maxRuns = 2 ** 31;
		try {
			queue.register(definitions);
			expect(await queue.getRunRecord("previous")).toMatchObject({ version: 1, outcome: { value: 7 } });
			expect(await queue.getSchedule("daily")).toMatchObject({ version: 1, runCount: maxRuns - 1, input: 42 });
			await queue.updateSchedule("daily", { version: latest, maxRuns });
			expect((await queue.triggerSchedule("daily")).action).toBe("started");
		} finally {
			await queue.close();
		}
		const reopened = await PostgresDurableEngine.open(db, { prefix, worker: false });
		try {
			expect(await reopened.getSchedule("daily")).toMatchObject({
				version: latest,
				maxRuns,
				runCount: maxRuns,
				paused: true,
			});
			expect(await reopened.resumeSchedule("daily")).toBe(false);
			expect((await reopened.triggerSchedule("daily")).action).toBe("completed_cap");
			expect(await reopened.listRuns({ status: "queued" })).toMatchObject([{ version: latest, input: 42 }]);
		} finally {
			await reopened.close();
		}
	});
});
