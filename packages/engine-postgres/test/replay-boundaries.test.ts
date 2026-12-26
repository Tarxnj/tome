import { checkWorkflowRevision } from "../../../test/workflow-revision.ts";
import { checkSignalConsumption } from "../../../test/sql-signal-consumption.ts";
import type { ActivityContext, WorkflowDefinition } from "@tome/core/engine";
import { expect, it, vi } from "vitest";
import { PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const run = { runId: "review", workflow: "review", input: null };
const gate = { signal: "release", key: "one" };
const versions = {
	workflows: [1, 2].map((version) => ({ name: run.workflow, version, run: async () => null })),
	activities: {},
};

it("rejects invalid registration metadata and shares one branch across concurrent version callers", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const next: WorkflowDefinition = {
			name: run.workflow,
			async run(wf) {
				if (!wf.version) throw new Error("Missing version gate");
				const calls = await Promise.all([wf.version("ship", 1, 2), wf.version("ship", 1, 3)]);
				return [...calls, await wf.version("ship", 1, 3)];
			},
		};
		try {
			expect(() => worker.register({ workflows: [next], activities: { "\ud800": async () => null } })).toThrow(
				/activity/i,
			);
			expect(() => worker.register({ workflows: [{ ...next, revision: "\ud800" }], activities: {} })).toThrow(
				/revision/i,
			);
			await expect(worker.startRun(run)).rejects.toThrow(/unknown workflow/i);
			worker.register({ workflows: [next], activities: {} });
			await worker.startRun(run);
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: [2, 2, 2],
			});
		} finally {
			await worker.close();
		}
	});
});

it("revalidates migrated signals and keeps an already journaled activity", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const worker = await PostgresDurableEngine.open(db);
		const delivery = vi.fn(async () => "unexpected");
		const next: WorkflowDefinition = {
			name: run.workflow,
			version: 2,
			signals: [
				{
					name: gate.signal,
					parse(input) {
						if (input !== true) throw new Error("Expected a confirmation");
						return true;
					},
				},
			],
			async run(wf) {
				const sent = await wf.step("mail", "send", null);
				await wf.waitForSignal("gate", [gate]);
				return sent;
			},
		};
		try {
			queue.register({
				workflows: [{ name: run.workflow, run: async () => null }, next],
				activities: { send: delivery },
			});
			for (const payload of [true, false]) {
				const id = String(payload);
				await queue.startRun({ ...run, runId: id, version: 1 });
				await queue.migrateRun(id, {
					toVersion: 2,
					migrate() {
						const journal = [
							{ kind: "step", stepKey: "step:mail", activity: "send", status: "ok", value: "sent" } as const,
						];
						const signal = { ...gate, payload };
						queueMicrotask(() => {
							journal.pop();
							signal.payload = !payload;
						});
						return { journal, signals: [signal] };
					},
				});
			}
			worker.register({ workflows: [next], activities: { send: delivery } });
			expect(await worker.waitForRun("true", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "sent",
			});
			expect(await worker.waitForRun("false", AbortSignal.timeout(5000))).toMatchObject({
				status: "failed",
				error: { message: "Expected a confirmation" },
			});
			expect(delivery).not.toHaveBeenCalled();
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it("closes an expired signal before a timer has a chance to resume the workflow", async () => {
	await withDatabase(async (db) => {
		let now = 1;
		const worker = await PostgresDurableEngine.open(db, { now: () => now, pollIntervalMs: 30000 });
		try {
			worker.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							return (await wf.waitForSignal("pause", [gate], { deadlineMs: 10000 })).kind;
						},
					},
				],
				activities: {},
			});
			await worker.startRun(run);
			await expect.poll(async () => (await worker.getRunRecord(run.runId))?.waitingSignals).toEqual([gate]);
			now = 10000;
			expect(await worker.sendSignal({ ...gate, runId: run.runId, payload: "late" })).toBe("closed");
			await worker.drive();
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toMatchObject({ value: "timeout" });
		} finally {
			await worker.close();
		}
	});
});

it("preserves the retry deadline on an early wake after an activity failure", async () => {
	await withDatabase(async (db) => {
		let now = 100;
		const worker = await PostgresDurableEngine.open(db, { now: () => now, pollIntervalMs: 30000 });
		const attempts: number[] = [];
		try {
			worker.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							return wf.step("send", "out", null, { retry: { maxAttempts: 2, initialDelayMs: 5000 } });
						},
					},
				],
				activities: {
					async out(_: null, { attempt }: ActivityContext) {
						attempts.push(attempt);
						if (attempt === 1) throw new Error("retry");
						return 7;
					},
				},
			});
			await worker.startRun(run);
			const parked = async () => (await worker.getRunRecord(run.runId))?.wakeAt;
			await expect.poll(parked).toBe(5100);
			await db.exec("UPDATE tome_engine_runs SET status='queued',wake_at=NULL WHERE run_id='review'");
			await worker.drive();
			await expect.poll(parked).toBe(5100);
			expect(attempts).toEqual([1]);
			now = 5100;
			await worker.drive();
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toMatchObject({
				status: "completed",
				value: 7,
			});
			expect(attempts).toEqual([1, 2]);
		} finally {
			await worker.close();
		}
	});
});

it("does not run or migrate a row when a database trigger rejects the update", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const worker = await PostgresDurableEngine.open(db, { pollIntervalMs: 120000 });
		const execute = vi.fn(async () => "delivered");
		try {
			queue.register(versions);
			await queue.startRun({ ...run, version: 1 });
			await db.exec(`CREATE FUNCTION hold_queue() RETURNS trigger LANGUAGE plpgsql AS $$
				BEGIN RETURN NULL; END $$;
				CREATE TRIGGER queue_hold BEFORE UPDATE ON tome_engine_runs
				FOR EACH ROW EXECUTE FUNCTION hold_queue()`);
			await expect(queue.migrateRun(run.runId, { toVersion: 2, migrate: () => ({ journal: [] }) })).rejects.toThrow(
				"changed state",
			);
			worker.register({ workflows: [{ name: run.workflow, run: execute }], activities: {} });
			await worker.drive();
			expect(execute).not.toHaveBeenCalled();
			expect(
				(await db.query("SELECT status,version::int AS version FROM tome_engine_runs WHERE run_id=$1", [run.runId]))
					.rows,
			).toEqual([{ status: "queued", version: 1 }]);
			await db.exec("DROP TRIGGER queue_hold ON tome_engine_runs");
			await worker.drive();
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "delivered",
			});
			expect(execute).toHaveBeenCalledTimes(1);
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it("does not dispatch a due schedule restored with its full run budget spent", async () => {
	await withDatabase(async (db) => {
		const now = Date.now();
		const engine = await PostgresDurableEngine.open(db, { now: () => now });
		const execute = vi.fn(async () => 1);
		try {
			await engine.createSchedule({
				scheduleId: "budget",
				workflow: run.workflow,
				input: null,
				spec: { kind: "interval", everyMs: 5000 },
				maxRuns: 1,
			});
			await db.query("UPDATE tome_engine_schedules SET run_count=1, next_run_at=$1 WHERE schedule_id='budget'", [
				now,
			]);
			engine.register({ workflows: [{ name: run.workflow, run: execute }], activities: {} });
			await engine.drive();
			expect(await engine.getSchedule("budget")).toMatchObject({ paused: true, runCount: 1 });
			expect(execute).not.toHaveBeenCalled();
		} finally {
			await engine.close();
		}
	});
});

it("honors a migration already performed inside the claim transaction", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const worker = await PostgresDurableEngine.open(db, {
			terminalParticipants: [
				{
					async beforeStart({ runId }, scope) {
						if (scope.kind !== "postgres") throw new Error("expected PostgreSQL");
						await scope.sql.query("UPDATE tome_engine_runs SET version=2,input_json=$1 WHERE run_id=$2", [
							JSON.stringify("already migrated"),
							runId,
						]);
					},
					beforeTerminal() {},
				},
			],
		});
		const migrate = vi.fn(() => ({ input: "duplicate", journal: [] }));
		try {
			queue.register(versions);
			await queue.startRun({ ...run, version: 1 });
			worker.register({
				workflows: [{ name: run.workflow, version: 2, migrate, run: async (_wf, input) => input }],
				activities: {},
			});
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "already migrated",
			});
			expect(migrate).not.toHaveBeenCalled();
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it("defers a claimed legacy job if its migration is withdrawn, then runs the original definition", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const migration = vi.fn(() => ({ input: "migrated", journal: [] }));
		const unexpected = vi.fn(async () => "wrong version");
		const latest = { name: run.workflow, version: 2, run: unexpected };
		const worker = await PostgresDurableEngine.open(db, {
			terminalParticipants: [
				{
					beforeStart() {
						worker.register({ workflows: [latest], activities: {} });
					},
					beforeTerminal() {},
				},
			],
		});
		try {
			queue.register(versions);
			await queue.startRun({ ...run, version: 1 });
			worker.register({ workflows: [{ ...latest, migrate: migration }], activities: {} });
			await worker.drive();
			await vi.waitFor(async () =>
				expect(
					(
						await db.query("SELECT status,version::int AS version FROM tome_engine_runs WHERE run_id=$1", [
							run.runId,
						])
					).rows,
				).toEqual([{ status: "queued", version: 1 }]),
			);
			worker.register({ workflows: [{ name: run.workflow, run: async () => "original" }], activities: {} });
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "original",
			});
			expect(unexpected).not.toHaveBeenCalled();
			expect(migration).not.toHaveBeenCalled();
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it("recognizes a timely delivery when a client retries after the deadline on a stopped worker", async () => {
	await withDatabase(async (db) => {
		let now = 1000;
		const config = { now: () => now };
		const job: WorkflowDefinition = {
			name: run.workflow,
			run: async (wf) => wf.waitForSignal("wait", [gate], { deadlineMs: 2000 }),
		};
		const definitions = { workflows: [job], activities: {} };
		const worker = await PostgresDurableEngine.open(db, config);
		try {
			worker.register(definitions);
			await worker.startRun(run);
			await expect.poll(async () => (await worker.getRunRecord(run.runId))?.waitingSignals).toEqual([gate]);
		} finally {
			await worker.close();
		}
		const sender = await PostgresDurableEngine.open(db, { ...config, worker: false });
		try {
			const answer = { ...gate, runId: run.runId, payload: "first" };
			now = 1999;
			expect(await sender.sendSignal(answer)).toBe("delivered");
			now = 2000;
			expect(await sender.sendSignal({ ...answer, payload: "second" })).toBe("duplicate");
		} finally {
			await sender.close();
		}
		const resumed = await PostgresDurableEngine.open(db, config);
		try {
			resumed.register(definitions);
			expect(await resumed.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: { kind: "signal", ...gate, value: "first" },
			});
		} finally {
			await resumed.close();
		}
	});
});

it("rounds fractional waits up and rejects non-finite sleep times before parking", async () => {
	await withDatabase(async (db) => {
		let now = 10;
		const worker = await PostgresDurableEngine.open(db, { now: () => now });
		try {
			worker.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							await expect(wf.sleepUntil("invalid", Number.NaN)).rejects.toThrow(RangeError);
							await wf.sleepUntil("short", 10.1);
							return wf.waitForSignal("gate", [gate], { deadlineMs: 11.1 });
						},
					},
				],
				activities: {},
			});
			await worker.startRun(run);
			await expect.poll(async () => (await worker.getRunRecord(run.runId))?.wakeAt).toBe(11);
			now = 11;
			await worker.drive();
			await expect.poll(async () => (await worker.getRunRecord(run.runId))?.wakeAt).toBe(12);
			now = 12;
			await worker.drive();
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: { kind: "timeout" },
			});
		} finally {
			await worker.close();
		}
	});
});

it("keeps a timed out signal address closed while the workflow is waiting on another signal", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { now: () => 30 });
		const next = { signal: "next", key: "two" };
		try {
			worker.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							const result = await wf.waitForSignal("first", [gate], { deadlineMs: 30 });
							await wf.waitForSignal("second", [next]);
							return result.kind;
						},
					},
				],
				activities: {},
			});
			await worker.startRun(run);
			await expect.poll(async () => (await worker.getRunRecord(run.runId))?.waitingSignals).toEqual([next]);
			expect(await worker.sendSignal({ runId: run.runId, ...gate, payload: "too late" })).toBe("closed");
			expect(await worker.sendSignal({ runId: run.runId, ...next, payload: "ok" })).toBe("delivered");
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "timeout",
			});
		} finally {
			await worker.close();
		}
	});
});

it("rejects a clock value in a migrated activity slot without dispatching the activity", async () => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const worker = await PostgresDurableEngine.open(db);
		const send = vi.fn(async () => "sent");
		try {
			queue.register(versions);
			await queue.startRun({ ...run, version: 1 });
			await queue.migrateRun(run.runId, {
				toVersion: 2,
				migrate: () => ({ journal: [{ kind: "now", stepKey: "step:mail", status: "ok", value: 1 }] }),
			});
			worker.register({
				workflows: [{ name: run.workflow, version: 2, run: async (wf) => wf.step("mail", "send", null) }],
				activities: { send },
			});
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toMatchObject({
				status: "failed",
				error: { message: expect.stringContaining("Replay mismatch") },
			});
			expect(send).not.toHaveBeenCalled();
		} finally {
			await worker.close();
			await queue.close();
		}
	});
});

it("settles exhausted signal waits and preserves replay, racing waits, deadlines and cancellation", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db);
		try {
			await checkSignalConsumption(
				engine,
				async () =>
					(await db.query("SELECT 1 FROM tome_engine_signal_waits WHERE run_id='interleaved'")).rows.length === 1,
			);
		} finally {
			await engine.close();
		}
	});
});

it("keeps in-flight versions across upgrades and accepts only the named previous activity", async () => {
	await withDatabase(async (db) =>
		checkWorkflowRevision(() => PostgresDurableEngine.open(db, { pollIntervalMs: 15, notifyChannel: false })),
	);
}, 30000);
