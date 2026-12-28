import type { PostgresValue } from "@tome/core/engine";
import { expect, it, vi } from "vitest";
import { PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const job = { runId: "run", workflow: "work", input: null };
const old = { name: job.workflow, version: 1, run: async () => "old" };
const options = { notifyChannel: false as const, pollIntervalMs: 60000 };

it("does not schedule immediate polls for other workers' queues, schedules or locked parents", async () => {
	await withDatabase(async (db) => {
		let now = 1000;
		const clock = { ...options, now: () => now };
		const queue = await PostgresDurableEngine.open(db, { ...clock, worker: false });
		const engine = await PostgresDurableEngine.open(db, clock);
		const snapshots: object[] = [];
		const query = db.query.bind(db);
		const observation = vi
			.spyOn(db, "query")
			.mockImplementation(async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
				const result = await query<T>(sql, params);
				if (sql.includes("AS next_sched")) snapshots.push(...result.rows);
				return result;
			});
		try {
			queue.register({ workflows: [old], activities: {} });
			await queue.startRun({ ...job, runId: "parent" });
			await queue.startRun(job);
			await db.exec(`UPDATE tome_engine_runs SET status='completing',supervision='drain',completion_json='{"status":"completed","value":"settled"}' WHERE run_id='parent';
 UPDATE tome_engine_runs SET parent_run_id='parent', parent_close_policy='cancel' WHERE run_id='run'`);
			const schedule = {
				scheduleId: "old",
				workflow: "work",
				version: 1,
				input: null,
				spec: { kind: "interval" as const, everyMs: 250 },
			};
			await queue.createSchedule(schedule);
			await queue.createSchedule({
				...schedule,
				scheduleId: "new",
				version: 2,
				spec: { kind: "interval", everyMs: 1500 },
			});
			now = 1450;
			engine.register({ workflows: [{ ...old, version: 2 }], activities: {} });
			await engine.drive();
			const latest = snapshots.at(-1);
			expect(latest).toMatchObject({ has_queued: false });
			expect(Number(latest && "next_sched" in latest ? latest.next_sched : NaN)).toBe(2500);
			expect(await queue.getRunRecord("run")).toMatchObject({ status: "queued" });
			expect((await queue.getSchedule("old"))?.runCount).toBe(0);
			engine.register({ workflows: [old], activities: {} });
			await engine.drive();
			expect(await engine.waitForRun("run", AbortSignal.timeout(2500))).toEqual({
				status: "completed",
				value: "old",
			});
			expect((await queue.getSchedule("old"))?.runCount).toBe(1);
		} finally {
			observation.mockRestore();
			await engine.close();
			await queue.close();
		}
	});
});

it("migrates a suspended workflow when its old definition is absent and leaves still supported waits parked", async () => {
	await withDatabase(async (db) => {
		const first = await PostgresDurableEngine.open(db, options);
		try {
			first.register({
				workflows: [{ ...old, run: (wf) => wf.waitForSignal("listen", [{ signal: "old", key: "input" }]) }],
				activities: {},
			});
			await first.startRun(job);
			await expect.poll(() => first.getRunRecord(job.runId)).toMatchObject({ status: "suspended" });
		} finally {
			await first.close();
		}
		const migrate = vi.fn(() => ({ input: "converted" }));
		const mixed = await PostgresDurableEngine.open(db, options);
		try {
			mixed.register({ workflows: [old, { ...old, version: 2, migrate }], activities: {} });
			await mixed.drive();
			expect(await mixed.getRunRecord(job.runId)).toMatchObject({ status: "suspended" });
			expect(migrate).not.toHaveBeenCalled();
		} finally {
			await mixed.close();
		}
		const second = await PostgresDurableEngine.open(db, options);
		try {
			second.register({
				workflows: [{ ...old, version: 2, migrate, run: async (_wf, input) => input }],
				activities: {},
			});
			await second.drive();
			await expect
				.poll(() => second.getRun("run"), { timeout: 1600 })
				.toEqual({ status: "completed", value: "converted" });
			expect(migrate).toHaveBeenCalledOnce();
		} finally {
			await second.close();
		}
	});
});
