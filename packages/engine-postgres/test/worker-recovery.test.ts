import { expectCapability } from "../../../test/expect-present.ts";
import { checkCancelledLease, sqlWorkerRecoveryCases } from "../../../test/sql-worker-recovery.ts";
import {
	defineCheckpointTask,
	JournaledStepError,
	useApplicationTransactionScope,
	type ActivityContext,
	type PostgresValue,
	type WorkflowContext,
} from "@tome/core/engine";
import { expect, it, vi } from "vitest";
import { postgresEngineFactory, PostgresDurableEngine } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

const run = { workflow: "work", runId: "run", input: null };
const complete = { workflows: [{ name: run.workflow, run: async () => "ready" }], activities: {} };
it.each([true, false])(
	"returns a claim on close and recovers after a failed lease release (disconnect %s)",
	async (disconnect) => {
		await withDatabase(async (db) => {
			const started = Promise.withResolvers<void>(),
				release = Promise.withResolvers<void>();
			const execute = vi.fn(async () => "lost");
			let startCount = 0;
			const issues: unknown[] = [];
			const unavailable = new Error("connection lost at shutdown");
			const timestamp = Date.now();
			const first = await PostgresDurableEngine.open(db, {
				now: () => timestamp,
				leaseMs: 500,
				onError: (error) => issues.push(error),
				terminalParticipants: [
					{
						async beforeStart() {
							if (++startCount === 2) {
								started.resolve();
								await release.promise;
							}
						},
						beforeTerminal() {},
					},
				],
			});
			try {
				first.register({ workflows: [{ name: run.workflow, run: execute }], activities: {} });
				await first.startRun(run);
				await started.promise;
				if (disconnect) vi.spyOn(db, "query").mockRejectedValueOnce(unavailable);
				const closing = first.close();
				release.resolve();
				await closing;
				expect(execute).not.toHaveBeenCalled();
				const state = await db.query(
					"SELECT status, lease_owner, lease_expires_at FROM tome_engine_runs WHERE run_id='run'",
				);
				expect(issues).toEqual(disconnect ? [unavailable] : []);
				if (disconnect) expect(state.rows).toMatchObject([{ status: "running", lease_owner: expect.any(String) }]);
				else expect(state.rows).toEqual([{ status: "queued", lease_owner: null, lease_expires_at: null }]);
				const second = await PostgresDurableEngine.open(db, { now: () => timestamp + 501 });
				try {
					second.register(complete);
					expect(await second.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
						status: "completed",
						value: "ready",
					});
				} finally {
					await second.close();
				}
			} finally {
				release.resolve();
				await first.close();
			}
		});
	},
);

it("recovers from a failed notification subscription and a temporary polling failure", async () => {
	await withDatabase(async (db) => {
		const errors: unknown[] = [];
		const query = db.query.bind(db);
		const unavailable = new Error("listen not available");
		const transient = new Error("poll failed");
		const worker = await PostgresDurableEngine.open(
			{
				...db,
				query: (sql, params) => db.query(sql, params),
				listen: async () => {
					throw unavailable;
				},
			},
			{ pollIntervalMs: 25, onError: (error) => errors.push(error) },
		);
		try {
			const fault = vi
				.spyOn(db, "query")
				.mockImplementation(async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
					if (sql.includes("status = 'suspended'") && !errors.includes(transient)) throw transient;
					return query<T>(sql, params);
				});
			worker.register(complete);
			await worker.startRun(run);
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "ready",
			});
			fault.mockRestore();
			expect(errors).toEqual([unavailable, transient]);
		} finally {
			await worker.close();
		}
	});
});

it.each(["poll", "renew"])(
	"observes remote cancellation through %s and rejects work after cancellation",
	async (mode) => {
		await withDatabase(async (db) => {
			const started = Promise.withResolvers<void>();
			const stop = Promise.withResolvers<unknown>();
			const missed = new Error("renewal missed");
			const errors: unknown[] = [];
			const worker = await PostgresDurableEngine.open(db, {
				leaseMs: mode === "poll" ? 9000 : 1000,
				pollIntervalMs: mode === "poll" ? 15 : 30000,
				notifyChannel: false,
				onError: (error) => errors.push(error),
			});
			const query = db.query.bind(db);
			let renewals = 0;
			const gate = vi
				.spyOn(db, "query")
				.mockImplementation(async <T extends object>(sql: string, params?: readonly PostgresValue[]) => {
					if (mode === "renew" && sql.includes("RETURNING cancel_requested") && ++renewals === 1) throw missed;
					return query<T>(sql, params);
				});
			try {
				const late = vi.fn(async () => null);
				worker.register({
					workflows: [
						{
							name: "work",
							async run(wf) {
								try {
									await wf.step("park", "park", null);
								} catch {
									return wf.step("late", "late", null);
								}
								return "unexpected";
							},
						},
					],
					activities: {
						async park(_: null, ctx: ActivityContext) {
							started.resolve();
							return new Promise<null>((_, reject) =>
								ctx.signal.addEventListener(
									"abort",
									() => {
										stop.resolve(ctx.signal.reason);
										reject(ctx.signal.reason);
									},
									{ once: true },
								),
							);
						},
						late,
					},
				});
				await worker.startRun(run);
				await started.promise;
				if (mode === "renew") await expect.poll(() => errors.includes(missed), { timeout: 3500 }).toBe(true);
				await query(
					"UPDATE tome_engine_runs SET cancel_requested=1, cancel_reason='owner withdrew' WHERE run_id='run'",
				);
				expect(await stop.promise).toMatchObject({ message: "owner withdrew" });
				expect(await worker.waitForRun("run", AbortSignal.timeout(5000))).toEqual({
					status: "cancelled",
					reason: "owner withdrew",
				});
				expect(late).not.toHaveBeenCalled();
				expect(errors).toEqual(mode === "renew" ? [missed] : []);
			} finally {
				gate.mockRestore();
				await worker.close();
			}
		});
	},
	15000,
);

it("discovers a remote submission after going idle when notifications are unavailable", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db, { pollIntervalMs: 25, notifyChannel: false });
		const remote = await PostgresDurableEngine.open(db, { worker: false, notifyChannel: false, pollIntervalMs: 25 });
		const quiet = Promise.withResolvers<void>();
		const query = db.query.bind(db);
		const observed = vi
			.spyOn(db, "query")
			.mockImplementation(async <T extends object>(sql: string, args?: readonly PostgresValue[]) => {
				const result = await query<T>(sql, args);
				if (sql.includes("AS next_sched")) quiet.resolve();
				return result;
			});
		try {
			worker.register(complete);
			remote.register(complete);
			await quiet.promise;
			await remote.startRun(run);
			await expect
				.poll(() => remote.getRun(run.runId), { timeout: 2500, interval: 50 })
				.toEqual({ status: "completed", value: "ready" });
		} finally {
			observed.mockRestore();
			await remote.close();
			await worker.close();
		}
	});
});

it.each(["timer", "manual"])(
	"reports the same cancellation in a live activity and its durable outcome (%s)",
	async (source) => {
		await withDatabase(async (db) => {
			let now = 10;
			const engine = await PostgresDurableEngine.open(db, { now: () => now, pollIntervalMs: 60000 });
			const started = Promise.withResolvers<void>();
			const stopped = Promise.withResolvers<unknown>();
			let runs = 0;
			try {
				engine.register({
					workflows: [{ name: "export", run: async (wf) => wf.step("generate", "generate", null) }],
					activities: {
						async generate(_: null, ctx: ActivityContext) {
							if (++runs > 1) return "ready";
							started.resolve();
							return new Promise<never>((_, reject) =>
								ctx.signal.addEventListener(
									"abort",
									() => {
										stopped.resolve(ctx.signal.reason);
										reject(ctx.signal.reason);
									},
									{ once: true },
								),
							);
						},
					},
				});
				const id = "room";
				await engine.createSchedule({
					scheduleId: id,
					spec: { kind: "interval", everyMs: 100 },
					workflow: "export",
					input: null,
					overlap: "cancel_previous",
					maxRuns: 2,
				});
				const first = await engine.triggerSchedule(id);
				if (!first.runId) throw new Error("Expected the first run to start");
				await started.promise;
				if (source === "timer") {
					now = 110;
					await engine.drive();
				} else await engine.triggerSchedule(id);
				const outcome = await engine.waitForRun(first.runId, AbortSignal.timeout(5_000));
				expect(outcome).toEqual({ status: "cancelled", reason: "Superseded by schedule room" });
				expect(await stopped.promise).toMatchObject({ message: "Superseded by schedule room" });
				const latest = await engine.getSchedule(id);
				if (!latest?.lastRunId) throw new Error("Expected the second run");
				expect(await engine.waitForRun(latest.lastRunId, AbortSignal.timeout(5_000))).toEqual({
					status: "completed",
					value: "ready",
				});
				expect(runs).toBe(2);
			} finally {
				await engine.close();
			}
		});
	},
);

it("runs eligible work behind a full page of blocked runs", async () => {
	await withDatabase(async (db) => {
		const submit = await PostgresDurableEngine.open(db, { worker: false });
		const worker = await PostgresDurableEngine.open(db, { concurrency: 1, pollIntervalMs: 100 });
		const definitions = {
			workflows: [
				{
					name: "work",
					async run(wf: WorkflowContext) {
						if (wf.runId === "a") await wf.waitForSignal("pause", [{ signal: "resume", key: "ok" }]);
						return wf.runId;
					},
				},
			],
			activities: {},
		};
		try {
			submit.register(definitions);
			await submit.startRun({ ...run, runId: "a", concurrencyKey: "busy" });
			for (let i = 0; i < 65; i++) await submit.startRun({ ...run, runId: `b-${i}`, concurrencyKey: "busy" });
			await submit.startRun({ ...run, runId: "z", concurrencyKey: "idle" });
			worker.register(definitions);
			await worker.drive();
			await expect.poll(async () => (await worker.getRunRecord("a"))?.status, { timeout: 3000 }).toBe("suspended");
			await expect
				.poll(() => worker.getRun("z"), { timeout: 3000 })
				.toMatchObject({ status: "completed", value: "z" });
			expect((await worker.getRunRecord("b-0"))?.status).toBe("queued");
		} finally {
			await worker.close();
			await submit.close();
		}
	});
});

it("retires queued work in the same transaction as cancellation and retries a rejected transition", async () => {
	await withDatabase(async (db) => {
		await db.exec("CREATE TABLE retirements (id text PRIMARY KEY, reason text)");
		let fail = true;
		const client = await PostgresDurableEngine.open(db, {
			worker: false,
			terminalParticipants: [
				{
					async beforeTerminal({ runId, outcome }, scope) {
						if (scope.kind !== "postgres" || outcome.status !== "cancelled")
							throw new Error("Expected cancellation");
						await scope.sql.query("INSERT INTO retirements VALUES ($1,$2)", [runId, outcome.reason ?? null]);
						if (fail) throw new Error("retirement rejected");
					},
				},
			],
		});
		try {
			client.register(complete);
			await client.startRun(run);
			await expect(client.cancelRun(run.runId, "stop")).rejects.toThrow("retirement rejected");
			expect((await client.getRunRecord(run.runId))?.status).toBe("queued");
			expect((await db.query("SELECT * FROM retirements")).rows).toEqual([]);
			fail = false;
			expect(await client.cancelRun(run.runId, "stop")).toBe("cancelled");
			expect(await client.cancelRun(run.runId, "again")).toBe("settled");
			expect((await db.query("SELECT * FROM retirements")).rows).toEqual([{ id: run.runId, reason: "stop" }]);
		} finally {
			await client.close();
		}
	});
});

it("deduplicates accepted starts when a restarted client has not loaded the workflow", async () => {
	await withDatabase(async (db) => {
		const writer = await PostgresDurableEngine.open(db, { worker: false });
		try {
			writer.register(complete);
			expect(await writer.startRun(run)).toEqual({ created: true, runId: run.runId });
		} finally {
			await writer.close();
		}
		const retry = await PostgresDurableEngine.open(db, { worker: false });
		try {
			expect(await retry.startRun(run)).toEqual({ created: false, runId: run.runId });
			await expect(retry.startRun({ ...run, runId: "new" })).rejects.toThrow("Unknown workflow");
			expect(await retry.getRun("new")).toBeUndefined();
		} finally {
			await retry.close();
		}
	});
});

it("accepts cancellation from an older worker and lets the matching version clean up after restart", async () => {
	await withDatabase(async (db) => {
		const abort = vi.fn(async () => {});
		const task = defineCheckpointTask<null, { phase: "hold" }, null>({
			name: run.workflow,
			version: 2,
			initial: () => ({ phase: "hold" }),
			phases: {
				hold: async ({ checkpoint }) => ({
					status: "sleeping",
					checkpoint,
					signals: [{ signal: "release", key: "lock" }],
				}),
			},
			abort,
		});
		const current = { workflows: [task.workflow], activities: task.activities };
		const first = await PostgresDurableEngine.open(db);
		try {
			first.register(current);
			await first.startRun(run);
			await expect.poll(async () => (await first.getRunRecord(run.runId))?.status).toBe("suspended");
		} finally {
			await first.close();
		}

		const older = await PostgresDurableEngine.open(db);
		try {
			older.register(complete);
			const cancelled = older.cancelRun(run.runId, "withdrawn");
			expect(await Promise.race([cancelled, new Promise((resolve) => setTimeout(resolve, 1500))])).toBe("cancelled");
			expect((await older.getRunRecord(run.runId))?.cancelRequested).toBe(true);
			expect(abort).not.toHaveBeenCalled();
		} finally {
			await older.close();
		}

		const replacement = await PostgresDurableEngine.open(db);
		try {
			replacement.register(current);
			expect(await replacement.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "cancelled",
				reason: "withdrawn",
			});
			expect(abort).toHaveBeenCalledTimes(1);
		} finally {
			await replacement.close();
		}
	});
});

it("suspends a protected cancellation wait until cleanup can resume after restart", async () => {
	await withDatabase(async (db) => {
		const cleanup = { signal: "release", key: "lock" };
		const finish = vi.fn(async () => "released");
		const definitions = {
			workflows: [
				{
					name: run.workflow,
					async run(wf: WorkflowContext) {
						try {
							return await wf.waitForSignal("work", [{ signal: "go", key: "start" }]);
						} finally {
							if (wf.signal.aborted && wf.withCleanup) {
								await wf.withCleanup(async (scope) => {
									await scope.waitForSignal("unlock", [cleanup]);
									await scope.step("finish", "finish", null);
								});
							}
						}
					},
				},
			],
			activities: { finish },
		};
		const first = await PostgresDurableEngine.open(db);
		const client = await PostgresDurableEngine.open(db, { worker: false });
		try {
			first.register(definitions);
			await first.startRun(run);
			await expect.poll(async () => (await first.getRunRecord(run.runId))?.status).toBe("suspended");
			expect(await client.cancelRun(run.runId, "stopped")).toBe("cancelled");
			await expect
				.poll(async () => (await first.getRunRecord(run.runId))?.waitingSignals, { timeout: 1500 })
				.toEqual([cleanup]);
		} finally {
			await first.close();
			await client.close();
		}
		expect(finish).not.toHaveBeenCalled();
		const resumed = await PostgresDurableEngine.open(db);
		try {
			resumed.register(definitions);
			expect(await resumed.sendSignal({ ...cleanup, runId: run.runId, payload: true })).toBe("delivered");
			expect(await resumed.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "cancelled",
				reason: "stopped",
			});
			expect(finish).toHaveBeenCalledTimes(1);
		} finally {
			await resumed.close();
		}
	});
});

it("releases a workflow awaiting its shutdown signal and resumes the run on a replacement worker", async () => {
	await withDatabase(async (db) => {
		const first = await PostgresDurableEngine.open(db);
		const entered = Promise.withResolvers<void>();
		const leave = Promise.withResolvers<void>();
		let stopped = false;
		try {
			first.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							wf.signal.addEventListener(
								"abort",
								() => {
									stopped = true;
									leave.resolve();
								},
								{ once: true },
							);
							entered.resolve();
							await leave.promise;
							return "discard";
						},
					},
				],
				activities: {},
			});
			await first.startRun(run);
			await entered.promise;
			const closing = first.close();
			await expect.poll(() => stopped).toBe(true);
			await closing;
			expect((await first.getRunRecord(run.runId))?.status).toBe("queued");
		} finally {
			leave.resolve();
			await first.close();
		}
		const second = await PostgresDurableEngine.open(db);
		try {
			second.register(complete);
			expect(await second.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "ready",
			});
		} finally {
			await second.close();
		}
	});
});

it("retains the result across a failed terminal hook without blocking unrelated work", async () => {
	await withDatabase(async (db) => {
		const error = new Error("retirement failed");
		const failure = Promise.withResolvers<unknown>();
		const runBody = vi.fn(async (wf: WorkflowContext) => wf.runId);
		const definitions = { workflows: [{ name: run.workflow, run: runBody }], activities: {} };
		const first = await PostgresDurableEngine.open(db, {
			pollIntervalMs: 25,
			onError: failure.resolve,
			terminalParticipants: [
				{
					beforeTerminal({ runId }) {
						if (runId === run.runId) throw error;
					},
				},
			],
		});
		try {
			first.register(definitions);
			await first.startRun(run);
			expect(await failure.promise).toBe(error);
			expect(await first.getRunRecord(run.runId)).toMatchObject({
				status: "completing",
				candidateOutcome: { status: "completed", value: run.runId },
			});
			await first.startRun({ ...run, runId: "unrelated" });
			expect(await first.waitForRun("unrelated", AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "unrelated",
			});
		} finally {
			await first.close();
		}
		const second = await PostgresDurableEngine.open(db, {
			terminalParticipants: [{ beforeTerminal() {} }],
		});
		try {
			second.register(definitions);
			expect(await second.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: run.runId,
			});
			expect(runBody).toHaveBeenCalledTimes(2);
		} finally {
			await second.close();
		}
	});
});

it.each(["run", "child"])("resumes manual settlement after a failed %s terminal hook", async (target) => {
	await withDatabase(async (db) => {
		const error = new Error("retirement rejected");
		const reported = Promise.withResolvers<unknown>();
		let executions = 0;
		const child = vi.fn(async () => null);
		const definitions = {
			workflows: [
				{
					name: run.workflow,
					supervision: "manual" as const,
					async run(wf: WorkflowContext) {
						const attempt = ++executions;
						if (target === "child")
							await wf.startChild("job", { runId: "child", workflow: "child", input: null });
						return attempt;
					},
				},
				{ name: "child", run: child },
			],
			activities: {},
		};
		const first = await PostgresDurableEngine.open(db, {
			concurrency: 1,
			now: () => 100,
			leaseMs: 500,
			onError: reported.resolve,
			terminalParticipants: [
				{
					beforeTerminal({ runId }) {
						if (runId === target) throw error;
					},
				},
			],
		});
		try {
			first.register(definitions);
			await first.startRun(run);
			expect(await reported.promise).toBe(error);
			if (target === "run") {
				expect(await first.getRunRecord(run.runId)).toMatchObject({
					status: "completing",
					candidateOutcome: { status: "completed", value: 1 },
				});
				await first.startRunForOwner(run.runId, { runId: "late", workflow: "child", input: null });
				expect(await first.getRunRecord("late")).toMatchObject({ parentRunId: run.runId, cancelRequested: true });
			}
		} finally {
			await first.close();
		}
		const next = await PostgresDurableEngine.open(db, {
			now: () => 601,
			terminalParticipants: [{ beforeTerminal() {} }],
		});
		try {
			next.register(definitions);
			expect(await next.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({ status: "completed", value: 1 });
			expect(executions).toBe(1);
			const childId = target === "child" ? "child" : "late";
			expect(await next.waitForRun(childId, AbortSignal.timeout(3000))).toEqual({
				status: "cancelled",
				reason: target === "child" ? `Parent run ${run.runId} closed` : "Owner run ended",
			});
			expect(child).not.toHaveBeenCalled();
		} finally {
			await next.close();
		}
	});
});

it("settles a manual parent with a terminal participant before its child finishes cleanup", async () => {
	await withDatabase(async (db) => {
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const worker = await PostgresDurableEngine.open(db, { terminalParticipants: [{ beforeTerminal() {} }] });
		try {
			worker.register({
				workflows: [
					{
						name: run.workflow,
						supervision: "manual",
						async run(wf) {
							await wf.startChild("job", { runId: "child", workflow: "child", input: null });
							await started.promise;
							return "done";
						},
					},
					{
						name: "child",
						async run() {
							started.resolve();
							await release.promise;
							return null;
						},
					},
				],
				activities: {},
			});
			await worker.startRun(run);
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "done",
			});
			expect(await worker.getRunRecord("child")).toMatchObject({ status: "running", cancelRequested: true });
			release.resolve();
			expect(await worker.waitForRun("child", AbortSignal.timeout(3000))).toMatchObject({ status: "cancelled" });
		} finally {
			release.resolve();
			await worker.close();
		}
	});
});

it.each(["write", "release"])("recovers an automatic migration after a %s failure", async (fault) => {
	await withDatabase(async (db) => {
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		try {
			queue.register(complete);
			await queue.startRun(run);
		} finally {
			await queue.close();
		}
		const reported = Promise.withResolvers<unknown>();
		const migrate = vi.fn(() => ({ input: "updated" }));
		const body = vi.fn(async (_wf: WorkflowContext, input: unknown) => String(input));
		const definitions = {
			workflows: [{ name: run.workflow, version: 2, migrate, run: body }],
			activities: {},
		};
		const first = await PostgresDurableEngine.open(
			{
				...db,
				async transaction(work) {
					const result = await db.transaction(work);
					if (
						fault === "release" &&
						result &&
						typeof result === "object" &&
						"version" in result &&
						result.version === 2
					)
						throw new Error("release failed after commit");
					return result;
				},
			},
			{ leaseMs: 500, now: () => 100, onError: reported.resolve },
		);
		try {
			if (fault === "write")
				await db.exec(
					"CREATE SEQUENCE writes; ALTER TABLE tome_engine_runs ADD CONSTRAINT first_write CHECK(version = 1 OR nextval('writes') > 1)",
				);
			first.register(definitions);
			const outcome = await Promise.race([
				reported.promise.then((error) => ({ interrupted: String(error) })),
				first.waitForRun(run.runId, AbortSignal.timeout(3000)),
			]);
			expect(outcome).toEqual({ interrupted: expect.stringContaining(fault) });
			expect(await first.getRunRecord(run.runId)).toMatchObject({
				status: "running",
				version: fault === "release" ? 2 : 1,
				input: fault === "release" ? "updated" : null,
			});
			expect(body).not.toHaveBeenCalled();
		} finally {
			await first.close();
		}
		const next = await PostgresDurableEngine.open(db, { now: () => 601 });
		try {
			next.register(definitions);
			expect(await next.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "updated",
			});
			expect(migrate).toHaveBeenCalledTimes(fault === "release" ? 1 : 2);
			expect(body).toHaveBeenCalledOnce();
		} finally {
			await next.close();
		}
	});
});

it("reclaims unrelated expired leases while a restart-limit participant retries", async () => {
	await withDatabase(async (db) => {
		const failure = new Error("retirement unavailable");
		const reported = Promise.withResolvers<unknown>();
		let reject = true;
		const body = vi.fn(async () => null);
		const worker = await PostgresDurableEngine.open(db, {
			maxReclaims: 0,
			now: () => 100,
			onError: reported.resolve,
			terminalParticipants: [
				{
					beforeTerminal({ runId }) {
						if (reject && runId === run.runId) throw failure;
					},
				},
			],
		});
		const queue = await PostgresDurableEngine.open(db, { worker: false });
		const definitions = {
			workflows: [{ name: run.workflow, supervision: "manual" as const, run: body }],
			activities: {},
		};
		try {
			queue.register(definitions);
			await queue.startRun(run);
			await queue.startRun({ ...run, runId: "unrelated" });
			await db.exec(
				"UPDATE tome_engine_runs SET status='running', lease_epoch=1, lease_owner='lost', lease_expires_at=99",
			);
			expect(await worker.recover()).toBe(2);
			worker.register(definitions);
			expect(await reported.promise).toBe(failure);
			const failed = { status: "failed", error: { code: "RESTART_LIMIT" } };
			expect(await worker.waitForRun("unrelated", AbortSignal.timeout(3000))).toMatchObject(failed);
			expect(await worker.getRunRecord(run.runId)).toMatchObject({ status: "completing", candidateOutcome: failed });
			reject = false;
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toMatchObject(failed);
			expect(body).not.toHaveBeenCalled();
		} finally {
			await queue.close();
			await worker.close();
		}
	});
});

it("never reclaims its own live execution during forced recovery", async () => {
	await withDatabase(async (db) => {
		const worker = await PostgresDurableEngine.open(db);
		const entered = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const effect = vi.fn(async () => {
			entered.resolve();
			await finish.promise;
			return "committed";
		});
		try {
			worker.register({
				workflows: [{ name: run.workflow, run: (wf) => wf.step("effect", "effect", null) }],
				activities: { effect },
			});
			await worker.startRun(run);
			await entered.promise;
			expect(await worker.recover({ forceReclaimAll: true })).toBe(0);
			finish.resolve();
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3000))).toEqual({
				status: "completed",
				value: "committed",
			});
			expect(effect).toHaveBeenCalledTimes(1);
		} finally {
			finish.resolve();
			await worker.close();
		}
	});
});

it.each(["journal", "release", "suspension"])(
	"recovers a step commit on another worker after a %s failure",
	async (fault) => {
		await withDatabase(async (db) => {
			const reported = Promise.withResolvers<unknown>();
			const first = await PostgresDurableEngine.open(
				{
					...db,
					async transaction(work) {
						const result = await db.transaction(work);
						if (fault === "release" && result === "saved") throw new Error("release failed after commit");
						return result;
					},
				},
				{ leaseMs: 500, now: () => 100, onError: reported.resolve },
			);
			const save = vi.fn(async (_: null, ctx: ActivityContext) => {
				const commit = expectCapability(ctx, "commit").commit(async ({ scope }) => {
					const tx = useApplicationTransactionScope(scope);
					if (tx.kind !== "postgres") throw new Error("Expected PostgreSQL");
					await tx.sql.exec("INSERT INTO receipts VALUES (1)");
					return "saved";
				});
				return fault === "release" ? commit.catch(() => "activity fallback") : commit;
			});
			const definitions = {
				workflows: [
					{
						name: run.workflow,
						async run(wf: WorkflowContext) {
							const value = await wf.step("save", "save", null).catch(() => "workflow fallback");
							if (fault === "suspension") await wf.sleepUntil("wake", 500);
							return value;
						},
					},
				],
				activities: { save },
			};
			try {
				await db.exec("CREATE TABLE receipts (id integer); CREATE SEQUENCE writes");
				if (fault === "journal")
					await db.exec(
						"ALTER TABLE tome_engine_journal ADD CONSTRAINT journal_failure CHECK(nextval('writes') > 1)",
					);
				if (fault === "suspension")
					await db.exec(
						"ALTER TABLE tome_engine_runs ADD CONSTRAINT suspension_failure CHECK(status <> 'suspended' OR nextval('writes') > 1)",
					);
				first.register(definitions);
				await first.startRun(run);
				const outcome = await Promise.race([
					reported.promise.then((error) => ({ interrupted: String(error) })),
					first.waitForRun(run.runId, AbortSignal.timeout(5000)),
				]);
				expect(outcome).toEqual({ interrupted: expect.stringContaining(fault) });
				expect(await first.getRun(run.runId)).toEqual({ status: "running" });
				expect(await first.getRunHistory(run.runId)).toMatchObject(
					fault === "journal" ? [] : [{ status: "ok", value: "saved" }],
				);
				expect((await db.query("SELECT * FROM receipts")).rows).toEqual(fault === "journal" ? [] : [{ id: 1 }]);
			} finally {
				await first.close();
			}
			const next = await PostgresDurableEngine.open(db, { now: () => 601 });
			try {
				next.register(definitions);
				expect(await next.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
					status: "completed",
					value: "saved",
				});
				expect(save).toHaveBeenCalledTimes(fault === "journal" ? 2 : 1);
				expect((await db.query("SELECT * FROM receipts")).rows).toEqual([{ id: 1 }]);
			} finally {
				await next.close();
			}
		});
	},
);

it.each(["callback", "validation"])("allows a workflow to handle an activity commit %s error", async (source) => {
	await withDatabase(async (db) => {
		const errors: unknown[] = [];
		const worker = await PostgresDurableEngine.open(db, { onError: (error) => errors.push(error) });
		try {
			worker.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							try {
								return await wf.step("save", "save", null);
							} catch (error) {
								if (error instanceof JournaledStepError) return error.message;
								throw error;
							}
						},
					},
				],
				activities: {
					async save(_, ctx) {
						return expectCapability(ctx, "commit").commit(async ({ scope }) => {
							const error = new Error("order rejected");
							if (source === "callback") throw error;
							useApplicationTransactionScope(scope).fail(error);
							return "unexpected";
						});
					},
				},
			});
			await worker.startRun(run);
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "order rejected",
			});
			expect(await worker.getRunHistory(run.runId)).toMatchObject([{ status: "err" }]);
			expect(errors).toEqual([]);
		} finally {
			await worker.close();
		}
	});
});

it("recovers a failed signal checkpoint instead of recording the workflow's fallback", async () => {
	await withDatabase(async (db) => {
		const errors: unknown[] = [];
		const worker = await PostgresDurableEngine.open(db, {
			leaseMs: 500,
			pollIntervalMs: 20,
			onError: (e) => errors.push(e),
		});
		try {
			await db.exec(
				"CREATE SEQUENCE writes; ALTER TABLE tome_engine_journal ADD CONSTRAINT first_write CHECK(nextval('writes') > 1)",
			);
			worker.register({
				workflows: [
					{
						name: run.workflow,
						async run(wf) {
							try {
								const wake = await wf.waitForSignal("first", [], { deadlineMs: 0 });
								return wake.kind;
							} catch {
								return "fallback";
							}
						},
					},
				],
				activities: {},
			});
			await worker.startRun(run);
			expect(await worker.waitForRun(run.runId, AbortSignal.timeout(3500))).toEqual({
				status: "completed",
				value: "timeout",
			});
			expect(errors.map(String).join(" ")).toContain("first_write");
		} finally {
			await worker.close();
		}
	});
});

it("cancels an unclaimed parent without loading its workflow, after its child's cleanup", async () => {
	await withDatabase(async (db) => {
		const client = await PostgresDurableEngine.open(db, { worker: false });
		const child = {
			name: "child",
			async run(wf: WorkflowContext) {
				return await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
			},
		};
		const owner = vi.fn(async () => null);
		const worker = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
		try {
			client.register({ workflows: [{ name: "parent", run: owner }, child], activities: {} });
			worker.register({ workflows: [child], activities: {} });
			await client.startRun({ runId: "parent", workflow: "parent", input: null });
			await client.startRunForOwner("parent", { runId: "child", workflow: "child", input: null });
			await expect.poll(async () => (await client.getRunRecord("child"))?.status).toBe("suspended");
			await worker.close();
			expect(await client.cancelRun("parent", "stop")).toBe("cancelled");
			expect((await client.getRunRecord("parent"))?.status).toBe("completing");
			const replacement = await PostgresDurableEngine.open(db, { pollIntervalMs: 10 });
			try {
				replacement.register({ workflows: [child], activities: {} });
				const outcome = await replacement.waitForRun("parent", AbortSignal.timeout(3000));
				expect(outcome).toEqual({ status: "cancelled", reason: "stop" });
				expect((await client.getRunRecord("child"))?.status).toBe("cancelled");
				expect(owner).not.toHaveBeenCalled();
			} finally {
				await replacement.close();
			}
		} finally {
			await worker.close();
			await client.close();
		}
	});
});

sqlWorkerRecoveryCases((check) =>
	withDatabase((db) => check(async (options) => postgresEngineFactory.create({ db, ...options }))),
);

it("preserves cancellation when the current lease exhausts the restart budget", async () => {
	await withDatabase(async (db) => {
		const engine = await PostgresDurableEngine.open(db, { maxReclaims: 0, worker: false });
		try {
			await checkCancelledLease(engine, (sql) => db.exec(sql));
		} finally {
			await engine.close();
		}
	});
});
