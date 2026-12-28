import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it, vi } from "vitest";
import { claimableWorkflows } from "../src/run-eligibility.ts";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";

const job = { runId: "task", workflow: "job", input: null };
const definitions = { workflows: [{ name: "job", run: async () => null }], activities: {} };
const signal = { runId: "missing", key: "once", signal: "ready", payload: null };
const migration = { toVersion: 1, migrate: () => ({}) };

it("uses a consistent earliest deadline across a sleeping task, a lease and a schedule", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, {
		now: () => 1000,
		hostTimers: false,
		workerPartition: { field: "tenant", value: null },
		ownsDb: true,
	});
	try {
		expect(await engine.nextWake()).toEqual({ active: false });
		engine.register(definitions);
		await engine.startRun(job);
		await engine.startRun({ ...job, runId: "other", input: { tenant: 2 } });
		expect(await engine.listRunnablePartitions()).toEqual([2]);
		await db.run("UPDATE tome_engine_runs SET status='suspended', wake_at=4000 WHERE run_id='task'");
		await db.run("UPDATE tome_engine_runs SET status='running', lease_expires_at=3000 WHERE run_id='other'");
		await engine.createSchedule({
			scheduleId: "alarm",
			workflow: "job",
			input: null,
			spec: { kind: "interval", everyMs: 500 },
		});
		expect(await engine.nextWake()).toEqual({ active: true, at: 1500 });
		await engine.pauseSchedule("alarm");
		expect(await engine.nextWake()).toEqual({ active: true, at: 3000 });
		await db.run("UPDATE tome_engine_runs SET lease_expires_at=5000 WHERE run_id='other'");
		expect(await engine.nextWake()).toEqual({ active: true, at: 4000 });
	} finally {
		await engine.close();
	}
});

it("reads the sweep deadlines in a single database request", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const reads = vi.spyOn(db, "get");
	const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 60000, ownsDb: true });
	try {
		reads.mockClear();
		engine.register(definitions);
		await engine.drive();
		const deadlines = reads.mock.calls.filter(([sql]) => /MIN\((wake_at|lease_expires_at|next_run_at)\)/i.test(sql));
		// One read schedules the host timer and one returns the wake plan to drive().
		expect(deadlines).toHaveLength(2);
		for (const [sql] of deadlines) expect(sql).toMatch(/wake_at[\s\S]*lease_expires_at[\s\S]*next_run_at/);
	} finally {
		await engine.close();
	}
});

it("preserves a writable database when a reader opens before the engine schema exists", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const seed = await SqliteDurableEngine.open(db);
		await seed.close();
		await expect(SqliteDurableEngine.open(db, { readOnly: true, prefix: "uncreated_" })).rejects.toThrow(
			"writer upgrade",
		);
		expect(await db.get("SELECT name FROM sqlite_master WHERE name='uncreated_schema_version'")).toBeUndefined();
	} finally {
		await db.close();
	}
});

it("distinguishes a missing target, an existing task and a closed owner", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { worker: false, hostTimers: false });
	const source = engine.taskGraphSource();
	try {
		engine.register(definitions);
		expect(await engine.migrateRun("none", migration)).toBe(false);
		expect(await engine.requeueFailedRun("none")).toBe(false);
		await expect(engine.startRun({ ...job, version: 4 })).rejects.toThrow("Unknown workflow: job v4");
		expect(await engine.sendSignal(signal)).toBe("not_found");
		await engine.startRun(job);
		expect(await engine.migrateRun("task", migration)).toBe(false);
		expect(await engine.requeueFailedRun("task")).toBe(false);
		expect(await engine.purgeSettledRuns({ statuses: [] })).toBe(0);
		const child = { ...job, runId: "child" };
		expect(await engine.startRunForOwner("task", child)).toMatchObject({ created: true });
		expect(await engine.startRunForOwner("task", child)).toMatchObject({ created: false });
		expect((await engine.listRuns()).items).toHaveLength(2);
		await engine.close();
		for (const operation of [
			() => engine.drive(),
			() => engine.startRun(job),
			() => engine.startRunForOwner("task", child),
			() => engine.migrateRun("task", migration),
			() => engine.requeueFailedRun("task"),
			() => source.read(BACKGROUND_CONTEXT),
			() => source.position?.(BACKGROUND_CONTEXT),
		]) {
			await expect(Promise.resolve().then<unknown>(operation)).rejects.toThrow("closed");
		}
		expect(await engine.sendSignal(signal)).toBe("closed");
	} finally {
		await engine.close();
		await db.close();
	}
});

it("leaves overdue schedules for other workers without requesting an immediate alarm", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	let now = 1000;
	const options = { now: () => now, hostTimers: false };
	const engine = await SqliteDurableEngine.open(db, options);
	const observer = await SqliteDurableEngine.open(db, { ...options, worker: false });
	try {
		engine.register({ workflows: [{ name: "job", version: 2, run: async () => null }], activities: {} });
		const input = { workflow: "job", input: null, spec: { kind: "interval" as const, everyMs: 500 } };
		await engine.createSchedule({ ...input, scheduleId: "older", version: 1 });
		await engine.createSchedule({ ...input, scheduleId: "other", workflow: "another" });
		await engine.createSchedule({ ...input, scheduleId: "here", spec: { kind: "interval", everyMs: 2000 } });
		now = 2000;
		expect(await observer.nextWake()).toEqual({ active: false, at: 1500 });
		expect(await engine.drive()).toEqual({ active: false, at: 3000 });
		expect(await engine.listRunRecords()).toEqual([]);
		engine.register(definitions);
		expect(await engine.nextWake()).toEqual({ active: false, at: 1500 });
		await engine.drive();
		expect((await engine.getSchedule("older"))?.runCount).toBe(1);
		expect((await engine.getSchedule("other"))?.runCount).toBe(0);
	} finally {
		await engine.close();
		await observer.close();
		await db.close();
	}
});

it("does not request a write transaction to scan an idle worker", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true, now: () => 1000 });
	try {
		engine.register(definitions);
		await engine.createSchedule({
			scheduleId: "later",
			workflow: "job",
			input: null,
			spec: { kind: "interval", everyMs: 2000 },
		});
		const writes = vi.spyOn(db, "transaction");
		expect(await engine.drive()).toEqual({ active: false, at: 3000 });
		expect(writes).not.toHaveBeenCalled();
	} finally {
		await engine.close();
	}
});

it("clears host alarms after a schedule is paused, edited or deleted", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const wakes: (number | undefined)[] = [];
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		now: () => 1000,
		ownsDb: true,
		onWake: ({ at }) => {
			wakes.push(at);
		},
	});
	const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
	try {
		engine.register(definitions);
		await engine.createSchedule({
			scheduleId: "a",
			workflow: "job",
			input: null,
			spec: { kind: "interval", everyMs: 500 },
		});
		await flush();
		await engine.pauseSchedule("a");
		await flush();
		await engine.resumeSchedule("a");
		await flush();
		await engine.updateSchedule("a", { paused: true });
		await flush();
		await engine.resumeSchedule("a");
		await flush();
		await engine.deleteSchedule("a");
		await flush();
		expect(wakes.slice(-6)).toEqual([1500, undefined, 1500, undefined, 1500, undefined]);
	} finally {
		await engine.close();
	}
});

it("can replace a schedule whose previous run was purged", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	try {
		engine.register(definitions);
		const schedule = {
			scheduleId: "repeat",
			workflow: "job",
			input: null,
			spec: { kind: "interval" as const, everyMs: 1000 },
			overlap: "cancel_previous" as const,
		};
		await engine.createSchedule(schedule);
		await engine.triggerSchedule("repeat");
		await engine.drive();
		expect(await engine.purgeSettledRuns()).toBe(1);
		expect(await engine.triggerSchedule("repeat")).toMatchObject({ action: "started" });
		await engine.drive();
		expect(await engine.triggerSchedule("repeat")).toMatchObject({ action: "started" });
	} finally {
		await engine.close();
	}
});

it("includes the implicit first version when a workflow also supplies a migration", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	try {
		const migrate = vi.fn(() => ({ input: "upgraded" }));
		engine.register({ workflows: [{ name: "job", migrate, run: async (_wf, input) => input }], activities: {} });
		await engine.startRun(job);
		await db.run("UPDATE tome_engine_runs SET version=0");
		await engine.drive();
		expect(await engine.getRun(job.runId)).toEqual({ status: "completed", value: "upgraded" });
		expect(migrate).toHaveBeenCalledOnce();
	} finally {
		await engine.close();
	}
});

it("runs cleanup for an old cancellation with no stored reason", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	const observed: string[] = [];
	try {
		engine.register({
			workflows: [
				{
					name: "job",
					run: async (wf) => {
						observed.push(String(wf.signal.reason));
						return "stale";
					},
				},
			],
			activities: {},
		});
		await engine.startRun(job);
		await db.run("UPDATE tome_engine_runs SET cancel_requested=1");
		await engine.drive();
		expect(observed).toEqual([expect.stringContaining("Run task cancelled")]);
		expect(await engine.getRun(job.runId)).toEqual({ status: "cancelled" });
	} finally {
		await engine.close();
	}
});

it("does not park after a sibling wait fails in the same pass", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true, now: () => 10 });
	try {
		engine.register({
			workflows: [
				{
					name: "job",
					run: async (wf) => {
						await Promise.all([wf.sleepUntil("later", 100), wf.waitForChild("bad", "absent")]);
						return null;
					},
				},
			],
			activities: {},
		});
		await engine.startRun(job);
		await engine.drive({ signal: AbortSignal.timeout(2000) });
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		expect(await engine.getRun(job.runId)).toMatchObject({
			status: "failed",
			error: { message: "Unknown run: absent" },
		});
		expect(await engine.nextWake()).toEqual({ active: false });
	} finally {
		await engine.close();
	}
});

it("keeps a schedule unclaimable when its name has no installed versions", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const filter = claimableWorkflows(new Map([["task", new Map()]]), "schedule");
		expect(
			await db.get(
				`SELECT * FROM (SELECT 'task' AS workflow,NULL AS version) r WHERE ${filter.sql}`,
				...filter.params,
			),
		).toBeUndefined();
	} finally {
		await db.close();
	}
});
