import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkflowDefinition } from "@tome/agent/engine";
import type { SqliteDatabase, SqliteExecutor, SqliteValue } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine, sqliteEngineFactory } from "../src/node.ts";

describe("SQLite replay and run management", () => {
	it("never purges a live run when the caller reuses its status filter", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { worker: false });
		try {
			engine.register({ workflows: [{ name: "job", run: async () => null }], activities: {} });
			await engine.startRun({ runId: "active", workflow: "job", input: null });
			const statuses: "completed"[] = ["completed"];
			const purging = engine.purgeSettledRuns({ statuses });
			Reflect.set(statuses, 0, "queued");
			expect(await purging).toBe(0);
			await expect(engine.purgeSettledRuns({ statuses })).rejects.toThrow(/status/);
			expect(await engine.getRunRecord("active")).toMatchObject({ status: "queued" });
		} finally {
			await engine.close();
		}
	});

	it("fails a missing activity or a repeated step key without performing a second effect", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { missingCodePolicy: "fail" });
		let calls = 0;
		try {
			engine.register({
				workflows: [
					{ name: "missing", run: (wf) => wf.step("first", "missing", null) },
					{
						name: "duplicate",
						async run(wf) {
							await wf.step("same", "record", null);
							return wf.step("same", "record", null);
						},
					},
				],
				activities: { record: async () => ++calls },
			});
			for (const workflow of ["missing", "duplicate"]) {
				await engine.startRun({ runId: workflow, workflow, input: null });
				const result = await engine.waitForRun(workflow, AbortSignal.timeout(5000));
				expect(result).toMatchObject({
					status: "failed",
					error: {
						message: expect.stringMatching(workflow === "missing" ? /Unknown activity/ : /Duplicate stepKey/),
					},
				});
			}
			expect(calls).toBe(1);
		} finally {
			await engine.close();
		}
	});
	it("waits for a missing activity and resumes on a replacement worker", async () => {
		const dir = mkdtempSync(join(tmpdir(), "missing-activity-"));
		const open = () =>
			openNodeSqliteEngine(join(dir, "runs.sqlite"), { missingCodePolicy: "wait", pollIntervalMs: 15 });
		const task: WorkflowDefinition = { name: "delayed", run: (wf) => wf.step("afterRestart", "ready", null) };
		let engine = await open();
		try {
			engine.register({ workflows: [task], activities: {} });
			await engine.startRun({ runId: "late", workflow: task.name, input: null });
			await expect
				.poll(async () => (await engine.getRunRecord("late"))?.status, { timeout: 5000 })
				.toBe("suspended");
			await engine.close();
			engine = await open();
			engine.register({ workflows: [task], activities: { ready: async () => "recorded" } });
			expect(await engine.waitForRun("late", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "recorded",
			});
		} finally {
			await engine.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("uses a caller-owned database through the engine factory and leaves it available to the host", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		try {
			expect(() => Reflect.apply(sqliteEngineFactory.create, undefined, [{ db, path: ":memory:" }])).toThrow(
				/either/,
			);
			let selected = false;
			const engine = await sqliteEngineFactory.create({
				get db() {
					if (selected) throw new Error("Database already selected");
					selected = true;
					return db;
				},
				worker: false,
				prefix: "shared_test_",
			});
			try {
				expect(
					await db.get(
						"SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name GLOB 'shared_test_*' LIMIT 1",
					),
				).toMatchObject({ present: 1 });
			} finally {
				await engine.close();
			}
			expect(await db.get("SELECT 1 AS present")).toMatchObject({ present: 1 });
		} finally {
			await db.close();
		}
	});
	it("detects replay mismatches, protects waited children from purge and validates run listing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-m3-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const engine1 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 15 });
			engine1.register({
				workflows: [
					{
						name: "m3.wf",
						version: 1,
						async run(ctx) {
							await ctx.step("s1", "actA", null);
							await ctx.waitForSignal("w", [{ signal: "go", key: "k" }]);
							return "ok";
						},
					},
				],
				activities: { actA: async () => "v1" },
			});
			await engine1.startRun({ runId: "m3-ver", workflow: "m3.wf", input: {} });
			await expect
				.poll(async () => (await engine1.getRunRecord("m3-ver"))?.status, { timeout: 5000 })
				.toBe("suspended");
			await engine1.close();

			const engine2 = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 15, missingCodePolicy: "fail" });
			try {
				engine2.register({
					workflows: [
						{
							name: "m3.wf",
							version: 2,
							async run() {
								return "v2";
							},
						},
					],
					activities: {},
				});
				await engine2.sendSignal({ runId: "m3-ver", signal: "go", key: "k", payload: true });
				const verOutcome = await engine2.waitForRun("m3-ver");
				expect(verOutcome.status).toBe("failed");
				if (verOutcome.status === "failed") {
					expect(verOutcome.error.code).toBe("WORKFLOW_VERSION_MISMATCH");
				}

				expect(await engine2.listRuns({ status: [] })).toEqual({ items: [] });
				const nanListed = await engine2.listRuns({ limit: Number.NaN });
				expect(nanListed.items.length).toBeGreaterThanOrEqual(1);
			} finally {
				await engine2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}

		// M3 activity mismatch + L2 waiter protection from purge
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			let pass = 0;
			const mismatchWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "m3.act",
				async run(ctx) {
					pass++;
					await ctx.step("s1", pass === 1 ? "actA" : "actB", null);
					if (pass === 1) await ctx.waitForSignal("w", [{ signal: "go", key: "k" }]);
					return "done";
				},
			};
			engine.register({
				workflows: [mismatchWf],
				activities: { actA: async () => "a", actB: async () => "b" },
			});
			await engine.startRun({ runId: "m3-act", workflow: "m3.act", input: {} });
			await expect
				.poll(async () => (await engine.getRunRecord("m3-act"))?.status, { timeout: 5000 })
				.toBe("suspended");
			await engine.sendSignal({ runId: "m3-act", signal: "go", key: "k", payload: true });
			const out = await engine.waitForRun("m3-act");
			expect(out.status).toBe("failed");
			if (out.status === "failed") {
				expect(out.error.message).toContain("Replay mismatch");
			}

			// L2: settled child referenced in waiters must not be purged while parent is still waiting.
			const parentWaitWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "l2.parent",
				async run(ctx) {
					const fast = await ctx.startChild("fast", {
						runId: "l2-fast",
						workflow: "l2.fast",
						input: {},
					});
					const slow = await ctx.startChild("slow", {
						runId: "l2-slow",
						workflow: "l2.slow",
						input: {},
					});
					const [r1, r2] = await Promise.all([fast.result(), slow.result()]);
					return `${r1.status}:${r2.status}`;
				},
			};
			engine.register({
				workflows: [
					parentWaitWf,
					{
						name: "l2.fast",
						async run() {
							return "f";
						},
					},
					{
						name: "l2.slow",
						async run(ctx) {
							await ctx.waitForSignal("go", [{ signal: "go", key: "k" }]);
							return "s";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "l2-parent", workflow: "l2.parent", input: {} });
			await expect
				.poll(async () => (await engine.getRunRecord("l2-slow"))?.status, { timeout: 5000 })
				.toBe("suspended");
			// Even if purge runs while l2-slow is still suspended, l2-parent must finish cleanly.
			await engine.purgeSettledRuns({ statuses: ["completed"] });
			await engine.sendSignal({ runId: "l2-slow", signal: "go", key: "k", payload: true });
			expect(await engine.waitForRun("l2-parent")).toEqual({ status: "completed", value: "completed:completed" });
		} finally {
			await engine.close();
		}
	});

	it("cancels race losers, requeues runs, preserves error identities, throttles heartbeats and recovers worker leases", async () => {
		// L1: cancelling a race loser before a later sleep must not spin-loop.
		const l1Engine = await sqliteEngineFactory.create({ path: ":memory:", pollIntervalMs: 15 });
		try {
			let parentPasses = 0;
			const parentWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "l1.parent",
				async run(ctx) {
					parentPasses++;
					const fast = await ctx.startChild("fast", { runId: "l1-fast", workflow: "l1.fast", input: {} });
					const slow = await ctx.startChild("slow", { runId: "l1-slow", workflow: "l1.slow", input: {} });
					await Promise.race([fast.result(), slow.result()]);
					await slow.cancel("drop-loser");
					const t0 = await ctx.now("t0");
					await ctx.sleepUntil("nap", t0 + 50);
					return "slept-cleanly";
				},
			};
			l1Engine.register({
				workflows: [
					parentWf,
					{
						name: "l1.fast",
						async run() {
							return "f";
						},
					},
					{
						name: "l1.slow",
						async run(ctx) {
							await ctx.waitForSignal("never", [{ signal: "never", key: "k" }]);
							return "s";
						},
					},
				],
				activities: {},
			});
			await l1Engine.startRun({ runId: "l1-parent", workflow: "l1.parent", input: {} });
			expect(await l1Engine.waitForRun("l1-parent")).toEqual({ status: "completed", value: "slept-cleanly" });
			expect(parentPasses).toBeLessThanOrEqual(4);
		} finally {
			await l1Engine.close();
		}

		// L3 + L10: preserved error.name/code on replay and resetJournal full replay.
		const l10Engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			let firstAttempt = true;
			let replayedMeta: { name?: string; code?: string } | undefined;
			const errWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "l10.wf",
				async run(ctx) {
					try {
						await ctx.step("charge", "charge", null, { retry: { maxAttempts: 1 } });
					} catch (error) {
						const err = error as Error & { code?: string };
						replayedMeta = { name: err.name, ...(err.code !== undefined && { code: err.code }) };
						await ctx.waitForSignal("inspect", [{ signal: "go", key: "k" }]);
						if (firstAttempt) throw error;
					}
					return "replayed-ok";
				},
			};
			l10Engine.register({
				workflows: [errWf],
				activities: {
					charge: async () => {
						if (firstAttempt) {
							const e = new Error("Insufficient funds") as Error & { code?: string };
							e.name = "CardDeclinedError";
							e.code = "CARD_DECLINED";
							throw e;
						}
						return "paid";
					},
				},
			});
			await l10Engine.startRun({ runId: "l10-run", workflow: "l10.wf", input: {} });
			await expect
				.poll(async () => (await l10Engine.getRunRecord("l10-run"))?.status, { timeout: 5000 })
				.toBe("suspended");
			await l10Engine.sendSignal({ runId: "l10-run", signal: "go", key: "k", payload: true });
			const failed = await l10Engine.waitForRun("l10-run");
			expect(failed.status).toBe("failed");
			expect(replayedMeta).toEqual({ name: "CardDeclinedError", code: "CARD_DECLINED" });

			firstAttempt = false;
			expect(await l10Engine.requeueFailedRun("l10-run", { resetJournal: true })).toBe(true);
			expect(await l10Engine.waitForRun("l10-run")).toEqual({ status: "completed", value: "replayed-ok" });
		} finally {
			await l10Engine.close();
		}

		// L9: burst heartbeats are throttled and flush latest payload.
		const rawDb = await openNodeSqliteDatabase(":memory:");
		let heartbeatUpdates = 0;
		const wrapExec = (exec: SqliteExecutor): SqliteExecutor => ({
			exec: (sql) => exec.exec(sql),
			run: (sql, ...params: SqliteValue[]) => {
				if (sql.includes("heartbeat_json = ?")) heartbeatUpdates++;
				return exec.run(sql, ...params);
			},
			runCounted: (sql, ...params: SqliteValue[]) => exec.runCounted(sql, ...params),
			get: (sql, ...params: SqliteValue[]) => exec.get(sql, ...params),
			all: (sql, ...params: SqliteValue[]) => exec.all(sql, ...params),
		});
		const countedDb: SqliteDatabase = {
			...wrapExec(rawDb),
			transaction: (cb) => rawDb.transaction((tx) => cb(wrapExec(tx))),
			close: () => rawDb.close(),
		};
		const l9Engine = await SqliteDurableEngine.open(countedDb, {
			pollIntervalMs: 15,
			heartbeatThrottleMs: 500,
			ownsDb: true,
		});
		try {
			l9Engine.register({
				workflows: [
					{
						name: "l9.wf",
						async run(ctx) {
							return (await ctx.step("burst", "burst", null)) as string;
						},
					},
				],
				activities: {
					burst: async (_input, actCtx) => {
						for (let i = 0; i < 50; i++) {
							const details = { seq: i };
							actCtx.heartbeat?.(details);
							details.seq = -1;
						}
						return "ok";
					},
				},
			});
			await l9Engine.startRun({ runId: "l9-run", workflow: "l9.wf", input: {} });
			expect(await l9Engine.waitForRun("l9-run")).toEqual({ status: "completed", value: "ok" });
			expect(heartbeatUpdates).toBeLessThanOrEqual(2);
			expect((await l9Engine.getRunRecord("l9-run"))?.heartbeat).toEqual({ seq: 49 });
		} finally {
			await l9Engine.close();
		}

		// L12: stable workerId with reclaimOwnLeasesOnOpen immediately reclaims own dead lease without touching another worker's lease.
		const dir = mkdtempSync(join(tmpdir(), "tome-l12-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const db = await openNodeSqliteDatabase(dbPath);
			const seedEngine = await SqliteDurableEngine.open(db, { workerId: "seed", worker: false, ownsDb: false });
			seedEngine.register({
				workflows: [
					{
						name: "l12.wf",
						async run() {
							return "done";
						},
					},
				],
				activities: {},
			});
			await seedEngine.startRun({ runId: "own-stale", workflow: "l12.wf", input: {} });
			await seedEngine.startRun({ runId: "other-live", workflow: "l12.wf", input: {} });
			const futureLease = Date.now() + 60_000;
			await db.run(
				`UPDATE tome_engine_runs SET status = 'running', lease_owner = 'worker-alpha', lease_expires_at = ? WHERE run_id = 'own-stale'`,
				futureLease,
			);
			await db.run(
				`UPDATE tome_engine_runs SET status = 'running', lease_owner = 'worker-beta', lease_expires_at = ? WHERE run_id = 'other-live'`,
				futureLease,
			);
			await seedEngine.close();
			await db.close();

			const restarted = await openNodeSqliteEngine(dbPath, {
				workerId: "worker-alpha",
				reclaimOwnLeasesOnOpen: true,
				pollIntervalMs: 15,
			});
			try {
				restarted.register({
					workflows: [
						{
							name: "l12.wf",
							async run() {
								return "recovered";
							},
						},
					],
					activities: {},
				});
				expect(await restarted.waitForRun("own-stale")).toEqual({ status: "completed", value: "recovered" });
				const other = await restarted.getRunRecord("other-live");
				expect(other?.status).toBe("running");
				expect(other?.leaseOwner).toBe("worker-beta");
			} finally {
				await restarted.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
