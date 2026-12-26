import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeClosedError } from "@tome/agent";
import type { WorkflowDefinition } from "@tome/agent/engine";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("SQLite worker leases", () => {
	it("never allows a delayed progress write to replace a newer heartbeat", async () => {
		let clock = 10000;
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => clock,
			heartbeatThrottleMs: 500,
		});
		try {
			engine.register({
				workflows: [{ name: "transfer", run: (wf) => wf.step("upload", "upload", null) }],
				activities: {
					async upload(_input, ctx) {
						ctx.heartbeat?.(1);
						ctx.heartbeat?.(2);
						clock += 550;
						ctx.heartbeat?.(3);
						return "sent";
					},
				},
			});
			await engine.startRun({ runId: "item", workflow: "transfer", input: null });
			await engine.drive();
			expect(await engine.getRun("item")).toEqual({ status: "completed", value: "sent" });
			expect((await engine.getRunRecord("item"))?.heartbeat).toBe(3);
		} finally {
			await engine.close();
			await db.close();
		}
	});

	it.each([undefined, 2])("does not start a child with an unknown workflow at version %s", async (version) => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { hostTimers: false });
		try {
			engine.register({
				workflows: [
					{
						name: "parent",
						async run(wf) {
							await wf.startChild("absent", {
								runId: "unreachable",
								workflow: "missing",
								input: null,
								...(version === undefined ? {} : { version }),
							});
							return "unexpected";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			await engine.drive();
			expect(await engine.getRun("parent")).toMatchObject({
				status: "failed",
				error: { message: version === undefined ? "Unknown workflow: missing" : "Unknown workflow: missing v2" },
			});
			expect(await engine.getRun("unreachable")).toBeUndefined();
		} finally {
			await engine.close();
			await db.close();
		}
	});

	it("picks up remote cancellation after a failed heartbeat and ignores late progress", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const failed = Promise.withResolvers<unknown>();
		const worker = await SqliteDurableEngine.open(db, {
			heartbeatThrottleMs: 20,
			leaseMs: 600,
			onError: failed.resolve,
		});
		const client = await SqliteDurableEngine.open(db, { worker: false });
		const resume = Promise.withResolvers<void>();
		const trigger =
			"CREATE TRIGGER reject_progress BEFORE UPDATE OF heartbeat_json ON tome_engine_runs WHEN NEW.heartbeat_json = '2' BEGIN SELECT RAISE(ABORT,'progress unavailable'); END";
		try {
			await db.exec(trigger);
			let reason: unknown;
			worker.register({
				workflows: [{ name: "report", run: (wf) => wf.step("upload", "upload", null) }],
				activities: {
					async upload(_input, ctx) {
						ctx.signal.addEventListener(
							"abort",
							() => {
								reason = ctx.signal.reason;
								ctx.heartbeat?.(3);
								resume.resolve();
							},
							{ once: true },
						);
						ctx.heartbeat?.(1);
						ctx.heartbeat?.(2);
						await resume.promise;
						return null;
					},
				},
			});
			expect(await client.cancelRun("absent")).toBe("not_found");
			await worker.startRun({ runId: "one", workflow: "report", input: null });
			expect(await failed.promise).toMatchObject({ message: expect.stringContaining("progress unavailable") });
			await db.exec("DROP TRIGGER reject_progress");
			expect(await client.cancelRun("one", "withdrawn")).toBe("cancelled");
			expect(await worker.waitForRun("one", AbortSignal.timeout(3000))).toEqual({
				status: "cancelled",
				reason: "withdrawn",
			});
			expect(reason).toMatchObject({ message: "withdrawn" });
			expect((await client.getRunRecord("one"))?.heartbeat).toBe(1);
		} finally {
			resume.resolve();
			await client.close();
			await worker.close();
			await db.close();
		}
	});

	it("reports a failed shutdown write and still releases local waiters", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const errors: unknown[] = [];
		const worker = await SqliteDurableEngine.open(db, { worker: false, onError: (error) => errors.push(error) });
		try {
			worker.register({ workflows: [{ name: "test", run: async () => null }], activities: {} });
			await worker.startRun({ runId: "one", workflow: "test", input: null });
			const waiting = expect(worker.waitForRun("one")).rejects.toThrow(/closed/);
			await db.exec("ALTER TABLE tome_engine_runs RENAME TO offline");
			await worker.close();
			await waiting;
			expect(errors).toContainEqual(
				expect.objectContaining({ message: expect.stringContaining("tome_engine_runs") }),
			);
		} finally {
			await worker.close();
			await db.close();
		}
	});

	it("stale worker with lost lease cannot overwrite newer worker's suspension or settle", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-c2-lease-"));
		const dbPath = join(dir, "engine.sqlite");
		try {
			const workerAStarted = Promise.withResolvers<void>();
			const releaseWorkerA = Promise.withResolvers<void>();
			const workerBParked = Promise.withResolvers<void>();
			const nowA = 1_000;
			let nowB = 1_000;

			const makeWf = (who: "A" | "B"): WorkflowDefinition<Record<string, never>, string> => ({
				name: "c2.wf",
				async run(ctx) {
					if (who === "A") {
						await ctx.step("work", "workA", null);
						await ctx.waitForSignal("wait-y", [{ signal: "Y", key: "k" }]);
						return "from-A";
					}
					await ctx.step("work", "workB", null);
					const wake = await ctx.waitForSignal("wait-x", [{ signal: "X", key: "k" }]);
					return `from-B:${wake.kind === "signal" ? String(wake.value) : "timeout"}`;
				},
			});

			const engineA = await openNodeSqliteEngine(dbPath, {
				workerId: "worker-A",
				leaseMs: 500,
				pollIntervalMs: 15,
				now: () => nowA,
			});
			const engineB = await openNodeSqliteEngine(dbPath, {
				workerId: "worker-B",
				leaseMs: 500,
				pollIntervalMs: 15,
				now: () => nowB,
			});

			try {
				engineA.register({
					workflows: [makeWf("A")],
					activities: {
						workA: async () => {
							workerAStarted.resolve();
							await releaseWorkerA.promise;
							return "ok";
						},
					},
				});

				await engineA.startRun({ runId: "c2-run", workflow: "c2.wf", input: {} });
				await workerAStarted.promise;

				nowB = 2_000;
				engineB.register({
					workflows: [makeWf("B")],
					activities: {
						workB: async () => {
							setTimeout(() => workerBParked.resolve(), 35);
							return "ok";
						},
					},
				});
				await workerBParked.promise;

				const beforeResume = await engineB.getRunRecord("c2-run");
				expect(beforeResume?.status).toBe("suspended");
				expect(beforeResume?.waitingSignals).toEqual([{ signal: "X", key: "k" }]);

				releaseWorkerA.resolve();
				await new Promise((r) => setTimeout(r, 60));

				const afterStaleA = await engineB.getRunRecord("c2-run");
				expect(afterStaleA?.status).toBe("suspended");
				expect(afterStaleA?.waitingSignals).toEqual([{ signal: "X", key: "k" }]);

				expect(await engineB.sendSignal({ runId: "c2-run", signal: "X", key: "k", payload: "go" })).toBe(
					"delivered",
				);
				expect(await engineB.waitForRun("c2-run")).toEqual({ status: "completed", value: "from-B:go" });
			} finally {
				await engineA.close();
				await engineB.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("engine never reclaims its own active run when the clock jumps past leaseMs", async () => {
		let currentTime = 1_000;
		const engine = await openNodeSqliteEngine(":memory:", {
			leaseMs: 500,
			pollIntervalMs: 15,
			now: () => currentTime,
		});
		try {
			let calls = 0;
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const wf: WorkflowDefinition<Record<string, never>, string> = {
				name: "h1.wf",
				async run(ctx) {
					return (await ctx.step("slow", "slow", null)) as string;
				},
			};
			engine.register({
				workflows: [wf],
				activities: {
					slow: async () => {
						calls++;
						entered.resolve();
						await release.promise;
						return "once";
					},
				},
			});

			await engine.startRun({ runId: "h1-run", workflow: "h1.wf", input: {} });
			await entered.promise;

			currentTime += 10_000;
			expect(await engine.recover()).toBe(0);
			await new Promise((r) => setTimeout(r, 40));
			expect(calls).toBe(1);

			release.resolve();
			expect(await engine.waitForRun("h1-run")).toEqual({ status: "completed", value: "once" });
			expect(calls).toBe(1);
		} finally {
			await engine.close();
		}
	});

	it("persistence error after activity succeeds releases lease without journaling step as err", async () => {
		const rawDb = await openNodeSqliteDatabase(":memory:");
		const reported: unknown[] = [];
		const engine = await SqliteDurableEngine.open(rawDb, {
			pollIntervalMs: 15,
			ownsDb: true,
			onError: (err) => reported.push(err),
		});
		try {
			await rawDb.exec(`CREATE TRIGGER reject_first_result BEFORE INSERT ON tome_engine_journal
				WHEN NEW.step_key = 'step:s1' AND NEW.value_json = '"ok-1"'
				BEGIN SELECT RAISE(ABORT, 'Simulated transient disk error'); END`);
			let calls = 0;
			const wf: WorkflowDefinition<Record<string, never>, string> = {
				name: "h4.wf",
				async run(ctx) {
					return (await ctx.step("s1", "doWork", null, { retry: { maxAttempts: 1 } })) as string;
				},
			};
			engine.register({
				workflows: [wf],
				activities: {
					doWork: async () => {
						calls++;
						return `ok-${calls}`;
					},
				},
			});

			await engine.startRun({ runId: "h4-run", workflow: "h4.wf", input: {} });
			const out = await engine.waitForRun<string>("h4-run");
			expect(out).toEqual({ status: "completed", value: "ok-2" });
			expect(reported.length).toBeGreaterThanOrEqual(1);
			const history = await engine.getRunHistory("h4-run");
			expect(history.every((e) => e.status === "ok")).toBe(true);
		} finally {
			await engine.close();
		}
	});

	it("RuntimeClosedError from an activity releases the lease instead of failing the run durably", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			let attempt = 0;
			const wf: WorkflowDefinition<Record<string, never>, string> = {
				name: "h7.wf",
				async run(ctx) {
					return (await ctx.step("op", "op", null, { retry: { maxAttempts: 1 } })) as string;
				},
			};
			engine.register({
				workflows: [wf],
				activities: {
					op: async () => {
						attempt++;
						if (attempt === 1) throw new RuntimeClosedError();
						return "resumed-on-worker-2";
					},
				},
			});

			await engine.startRun({ runId: "h7-run", workflow: "h7.wf", input: {} });
			expect(await engine.waitForRun("h7-run")).toEqual({ status: "completed", value: "resumed-on-worker-2" });
			expect(attempt).toBe(2);
		} finally {
			await engine.close();
		}
	});
});
