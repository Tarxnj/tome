import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { fromPglite, PostgresDurableEngine } from "../src/index.ts";
import { checkRetriedSchedule } from "../../../test/retry-transaction.ts";
import { withDatabase } from "./database-fixture.ts";

it("discards a rolled-back schedule cancellation before retry", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { worker: false });
		try {
			engine.register({ workflows: [{ name: "report", run: async () => null }], activities: {} });
			await checkRetriedSchedule(db, engine);
		} finally {
			await engine.close();
		}
	});
});

it("rejects invalid schedule policies and limits before persisting a change", async () => {
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const engine = await PostgresDurableEngine.open(db, { worker: false });
	try {
		const initial = {
			scheduleId: "daily",
			workflow: "report",
			input: null,
			spec: { kind: "interval", everyMs: 1000 },
			paused: true,
		} as const;
		const invalid: Record<string, unknown>[] = [
			{ overlap: "unknown" },
			{ misfire: "unknown" },
			{ maxRuns: 0 },
			{ maxRuns: 1.5 },
			{ workflow: " " },
		];
		for (const patch of invalid) {
			await assert.rejects(engine.createSchedule({ ...initial, ...patch }), RangeError);
			assert.equal(await engine.getSchedule(initial.scheduleId), undefined);
		}
		const saved = await engine.createSchedule(initial);
		for (const patch of invalid) {
			await assert.rejects(engine.updateSchedule(saved.scheduleId, patch), RangeError);
			assert.deepEqual(await engine.getSchedule(saved.scheduleId), saved);
		}
	} finally {
		await engine.close();
		await db.close();
	}
});

it.each(["resume", "update"])("wakes an idle worker when a remote %s activates a schedule", async (action) => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { now: () => 1100, pollIntervalMs: 60000 });
		const client = await PostgresDurableEngine.open(db, { now: () => 1000, worker: false });
		try {
			worker.register({ workflows: [{ name: "report", run: async () => "sent" }], activities: {} });
			const { scheduleId } = await client.createSchedule({
				scheduleId: "report",
				workflow: "report",
				input: null,
				spec: { kind: "interval", everyMs: 100 },
				paused: true,
				maxRuns: 1,
			});
			await worker.drive();
			if (action === "resume") assert.equal(await client.resumeSchedule(scheduleId), true);
			else assert.equal((await client.updateSchedule(scheduleId, { paused: false }))?.paused, false);
			await expect.poll(() => client.getSchedule(scheduleId), { timeout: 2500 }).toMatchObject({ runCount: 1 });
			const runId = (await client.getSchedule(scheduleId))?.lastRunId;
			assert.ok(runId);
			assert.deepEqual(await client.waitForRun(runId, AbortSignal.timeout(2500)), {
				status: "completed",
				value: "sent",
			});
		} finally {
			await client.close();
			await worker.close();
		}
	});
});

it("replaces a queued manual run once, wakes its callers independently and stops at the cap", async () => {
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const engine = await PostgresDurableEngine.open(db, { worker: false });
	try {
		engine.register({
			workflows: [
				{
					name: "report",
					async run() {
						return null;
					},
				},
			],
			activities: {},
		});
		const id = "reports";
		const trigger = () => engine.triggerSchedule(id);
		await assert.rejects(trigger(), /Unknown schedule/);
		await engine.createSchedule({
			scheduleId: id,
			workflow: "report",
			input: null,
			spec: { kind: "interval", everyMs: 100 },
			overlap: "skip",
			maxRuns: 2,
		});
		const first = await trigger();
		assert.ok(first.runId);
		assert.equal((await trigger()).action, "skipped_overlap");
		const observed = Promise.all([engine.waitForRun(first.runId), engine.waitForRun(first.runId)]);
		await engine.updateSchedule(id, { overlap: "cancel_previous" });
		const next = await trigger();
		assert.ok(next.runId);
		assert.notEqual(first.runId, next.runId);
		const [left, right] = await observed;
		assert.equal(left.status, "cancelled");
		assert.deepEqual(left, right);
		assert.notEqual(left, right);
		assert.equal(await engine.cancelRun(first.runId), "settled");
		assert.equal((await trigger()).action, "completed_cap");
		assert.equal((await engine.getSchedule(id))?.runCount, 2);
		assert.equal(await engine.cancelRun(next.runId), "cancelled");
		assert.equal(await engine.recover(), 0);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("distinguishes timer misfires from overlaps and cancels a suspended predecessor", async () => {
	let now = 1000;
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const engine = await PostgresDurableEngine.open(db, { now: () => now, pollIntervalMs: 10 });
	try {
		engine.register({
			workflows: [
				{
					name: "review",
					async run(wf) {
						await wf.waitForSignal("hold", [{ signal: "accept", key: "k" }]);
						return true;
					},
				},
			],
			activities: {},
		});
		const id = "review-day";
		await engine.createSchedule({
			scheduleId: id,
			workflow: "review",
			input: null,
			spec: { kind: "interval", everyMs: 100 },
			misfire: "skip",
			overlap: "skip",
			maxRuns: 2,
		});
		now = 1400;
		await engine.drive();
		assert.equal((await engine.getSchedule(id))?.nextRunAt, 1500);
		assert.equal((await engine.getSchedule(id))?.runCount, 0);
		now = 1500;
		await engine.drive();
		const first = (await engine.getSchedule(id))?.lastRunId;
		assert.ok(first);
		const timeout = AbortSignal.timeout(4000);
		while ((await engine.getRunRecord(first))?.status !== "suspended") {
			timeout.throwIfAborted();
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		now = 1600;
		await engine.drive();
		assert.equal((await engine.getSchedule(id))?.runCount, 1);
		await engine.updateSchedule(id, { overlap: "cancel_previous" });
		now = 1700;
		await engine.drive();
		assert.equal((await engine.waitForRun(first, timeout)).status, "cancelled");
		const latest = await engine.getSchedule(id);
		assert.equal(latest?.runCount, 2);
		assert.equal(latest?.paused, true);
		assert.ok(latest?.lastRunId);
		assert.equal(
			await engine.sendSignal({ runId: latest.lastRunId, signal: "accept", key: "k", payload: true }),
			"delivered",
		);
		assert.deepEqual(await engine.waitForRun(latest.lastRunId, timeout), { status: "completed", value: true });
	} finally {
		await engine.close();
		await db.close();
	}
});
