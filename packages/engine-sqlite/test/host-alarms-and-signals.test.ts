import { expectCapability } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRuntime,
	defineSignal,
	defineWorkflow,
	InProcessEngine,
	ReplayTestEngine,
	SignalValidationError,
} from "@tome/agent";
import { createModels, Type } from "@tome/ai";
import { createDurableObjectAlarmScheduler } from "@tome/spine/sqlite/cloudflare";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it, vi } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import type { EngineWakeSchedule } from "../src/engine-api.ts";

describe("Host alarm scheduling (serverless / Durable Object eviction)", () => {
	it("reports a background alarm read failure and accepts a later wake for queued work", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const onError = vi.fn();
		const onWake = vi.fn();
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => 1000,
			ownsDb: true,
			onError,
			onWake,
		});
		try {
			engine.register({ workflows: [{ name: "send", run: async () => "ok" }], activities: {} });
			await engine.drive();
			const failed = new Error("alarm storage unavailable");
			const read = vi.spyOn(engine, "nextWake").mockRejectedValueOnce(failed);
			await engine.startRun({ runId: "first", workflow: "send", input: null });
			await expect.poll(() => read.mock.calls.length).toBeGreaterThan(0);
			await engine.startRun({ runId: "second", workflow: "send", input: null });
			await expect.poll(() => onWake.mock.calls.at(-1)?.[0]).toEqual({ active: true, at: 1000 });
			expect(onError.mock.calls).toEqual([[failed]]);
			await expect(engine.drive()).resolves.toEqual({ active: false });
			for (const id of ["first", "second"])
				expect(await engine.getRun(id)).toEqual({ status: "completed", value: "ok" });
		} finally {
			await engine.close();
		}
	});

	it("releases an interrupted drive and keeps the active lease deadline visible to another worker", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => 10000,
			workerId: "owner",
			leaseMs: 5000,
		});
		const observer = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => 10000,
			workerId: "observer",
			worker: false,
		});
		const started = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const stop = new AbortController();
		try {
			engine.register({
				workflows: [{ name: "hold", run: async (wf) => wf.step("work", "save", null) }],
				activities: {
					save: async () => {
						started.resolve();
						await finish.promise;
						return "saved";
					},
				},
			});
			await engine.startRun({ runId: "held", workflow: "hold", input: null });
			const driving = engine.drive({ signal: stop.signal });
			await started.promise;
			const reason = new Error("stop waiting");
			stop.abort(reason);
			await expect(driving).rejects.toBe(reason);
			await expect(observer.nextWake()).resolves.toEqual({ active: true, at: 15000 });
			finish.resolve();
			await engine.drive();
			await expect(observer.getRun("held")).resolves.toEqual({ status: "completed", value: "saved" });
		} finally {
			finish.resolve();
			await engine.close();
			await observer.close();
			await db.close();
		}
	});

	it("drives sleeping, retrying, and deadline-waiting workflows across simulated eviction with hostTimers: false", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-host-alarms-"));
		const dbPath = join(dir, "do.sqlite");
		let clock = 10_000;
		let scheduledAlarm: number | null = null;
		const storage = {
			async setAlarm(at: number | Date) {
				scheduledAlarm = at instanceof Date ? at.getTime() : at;
			},
			async deleteAlarm() {
				scheduledAlarm = null;
			},
		};
		const onWake = createDurableObjectAlarmScheduler(storage);

		const openEvictedEngine = async (failFirstAttempt: boolean) => {
			let attempts = 0;
			const db = await openNodeSqliteDatabase(dbPath);
			const engine = await SqliteDurableEngine.open(db, {
				hostTimers: false,
				onWake,
				now: () => clock,
				ownsDb: true,
			});
			engine.register({
				workflows: [
					defineWorkflow({
						name: "alarmed-flow",
						async run(wf) {
							const t0 = await wf.now("t0");
							await wf.sleepUntil("wait-sleep", t0 + 5_000);
							const retried = await wf.step("flaky", "work.flaky", null, {
								retry: { maxAttempts: 2, initialDelayMs: 2_000 },
							});
							const t1 = await wf.now("t1");
							const sig = await wf.waitForSignal("approval", [{ signal: "approval", key: "k" }], {
								deadlineMs: t1 + 3_000,
							});
							return { retried, sigKind: sig.kind };
						},
					}),
				],
				activities: {
					"work.flaky": async () => {
						attempts++;
						if (failFirstAttempt && attempts === 1) throw new Error("transient");
						return "ok";
					},
				},
			});
			return engine;
		};

		try {
			const e1 = await openEvictedEngine(true);
			await e1.startRun({ runId: "do-1", workflow: "alarmed-flow", input: null });
			const w1 = await e1.drive();
			expect(w1).toEqual({ active: false, at: 15_000 });
			expect(scheduledAlarm).toBe(15_000);
			await e1.close();

			clock = 15_000;
			scheduledAlarm = null;
			const e2 = await openEvictedEngine(true);
			const w2 = await e2.drive();
			expect(w2).toEqual({ active: false, at: 17_000 });
			expect(scheduledAlarm).toBe(17_000);
			await e2.close();

			clock = 17_000;
			scheduledAlarm = null;
			const e3 = await openEvictedEngine(false);
			const w3 = await e3.drive();
			expect(w3).toEqual({ active: false, at: 20_000 });
			expect(scheduledAlarm).toBe(20_000);
			await e3.close();

			clock = 20_000;
			scheduledAlarm = null;
			const e4 = await openEvictedEngine(false);
			const w4 = await e4.drive();
			expect(w4).toEqual({ active: false });
			expect(scheduledAlarm).toBeNull();
			expect(await e4.getRun("do-1")).toEqual({
				status: "completed",
				value: { retried: "ok", sigKind: "timeout" },
			});
			await e4.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("does not spin alarms when a queued run is blocked behind a suspended concurrency key holder", async () => {
		const clock = 50_000;
		const wakes: EngineWakeSchedule[] = [];
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			onWake: (wake) => {
				wakes.push(wake);
			},
			now: () => clock,
			ownsDb: true,
		});
		try {
			engine.register({
				workflows: [
					defineWorkflow({
						name: "keyed",
						async run(wf) {
							await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
							return "done";
						},
					}),
				],
				activities: {},
			});
			await engine.startRun({ runId: "k1", workflow: "keyed", concurrencyKey: "room:1", input: null });
			await engine.startRun({ runId: "k2", workflow: "keyed", concurrencyKey: "room:1", input: null });
			const wake = await engine.drive();
			expect(wake.active).toBe(true);
			expect(wake.at).toBeUndefined();
			expect(wakes.at(-1)).toEqual({ active: true });

			await engine.sendSignal({ runId: "k1", signal: "go", key: "k", payload: null });
			await expect.poll(() => wakes.at(-1)).toEqual({ active: true, at: clock });
		} finally {
			await engine.close();
		}
	});

	it("does not spin alarms for an unclaimable activity_child whose parent is suspended on retry backoff", async () => {
		let clock = 100_000;
		let attempts = 0;
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => clock,
			ownsDb: true,
		});
		try {
			engine.register({
				workflows: [
					defineWorkflow({
						name: "child-flow",
						async run() {
							return "child-ok";
						},
					}),
					defineWorkflow({
						name: "parent-flow",
						async run(wf) {
							return wf.step("spawn", "act.spawn", null, {
								retry: { maxAttempts: 2, initialDelayMs: 5_000 },
							});
						},
					}),
				],
				activities: {
					"act.spawn": async (_input, act) => {
						attempts++;
						const child = await expectCapability(act, "startChild").startChild("sub", {
							runId: "act-child-1",
							workflow: "child-flow",
							input: null,
						});
						if (attempts === 1) throw new Error("retry parent");
						const outcome = await child.result();
						if (outcome.status !== "completed") throw new Error("child failed");
						return outcome.value;
					},
				},
			});
			await engine.startRun({ runId: "parent-1", workflow: "parent-flow", input: null });
			const wake = await engine.drive();
			expect((await engine.getRunRecord("parent-1"))?.status).toBe("suspended");
			expect((await engine.getRunRecord("act-child-1"))?.status).toBe("queued");
			expect(wake).toEqual({ active: true, at: 105_000 });

			clock = 105_000;
			const doneWake = await engine.drive();
			expect(doneWake).toEqual({ active: false });
			expect(await engine.getRun("parent-1")).toEqual({ status: "completed", value: "child-ok" });
		} finally {
			await engine.close();
		}
	});

	it("preserves wake notification and avoids background pumps when startRun fires during drive onWake", async () => {
		const clock = 200_000;
		const wakes: EngineWakeSchedule[] = [];
		const gate = Promise.withResolvers<void>();
		const onWakeEntered = Promise.withResolvers<void>();
		let pauseFirstIdle = true;
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			now: () => clock,
			ownsDb: true,
			onWake: async (wake) => {
				wakes.push(wake);
				if (pauseFirstIdle && !wake.active && wake.at === undefined) {
					pauseFirstIdle = false;
					onWakeEntered.resolve();
					await gate.promise;
				}
			},
		});
		try {
			engine.register({
				workflows: [
					defineWorkflow({
						name: "quick",
						async run(_wf, input: string) {
							return input;
						},
					}),
				],
				activities: {},
			});
			await engine.startRun({ runId: "q1", workflow: "quick", input: "first" });
			const drivePromise = engine.drive();
			await onWakeEntered.promise;

			await engine.startRun({ runId: "q2", workflow: "quick", input: "second" });
			gate.resolve();
			await drivePromise;

			await expect.poll(() => wakes.at(-1)).toEqual({ active: true, at: clock });
			expect((await engine.getRunRecord("q2"))?.status).toBe("queued");

			const finalWake = await engine.drive();
			expect(finalWake).toEqual({ active: false });
			expect(await engine.getRun("q2")).toEqual({ status: "completed", value: "second" });
		} finally {
			await engine.close();
		}
	});

	it("returns { active: false } from drive() without DB errors if close() runs concurrently", async () => {
		const entered = Promise.withResolvers<void>();
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, {
			hostTimers: false,
			ownsDb: true,
		});
		engine.register({
			workflows: [
				defineWorkflow({
					name: "slow-close",
					async run(wf) {
						return wf.step("wait", "act.wait", null);
					},
				}),
			],
			activities: {
				"act.wait": async (_input, act) => {
					entered.resolve();
					await new Promise<void>((resolve) => {
						act.signal.addEventListener("abort", () => resolve(), { once: true });
					});
					return "aborted";
				},
			},
		});
		await engine.startRun({ runId: "sc-1", workflow: "slow-close", input: null });
		const drivePromise = engine.drive();
		await entered.promise;
		const [driveResult] = await Promise.all([drivePromise, engine.close()]);
		expect(driveResult).toEqual({ active: false });
		expect(await engine.nextWake()).toEqual({ active: false });
	});
});

describe("Schema-validated incoming signals", () => {
	const ApprovalSignal = defineSignal({
		name: "approval",
		schema: Type.Object({
			approved: Type.Boolean(),
			reviewer: Type.String({ minLength: 1 }),
		}),
	});

	it("validates incoming signals in SqliteDurableEngine, InProcessEngine, and ReplayTestEngine", async () => {
		const workflow = defineWorkflow({
			name: "gated-approval",
			signals: [ApprovalSignal],
			async run(wf) {
				const wake = await wf.waitForSignal<{ readonly approved: boolean; readonly reviewer: string }>("approval", [
					ApprovalSignal.key("req-1"),
				]);
				if (wake.kind !== "signal") throw new Error("timeout");
				return wake.value;
			},
		});

		const db = await openNodeSqliteDatabase(":memory:");
		const sqliteEngine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		const inProcessEngine = new InProcessEngine();
		const replayEngine = new ReplayTestEngine();
		const engines = [sqliteEngine, inProcessEngine, replayEngine] as const;

		try {
			for (const [index, engine] of engines.entries()) {
				engine.register({ workflows: [workflow], activities: {} });
				const runId = `sig-${index}`;
				await engine.startRun({ runId, workflow: workflow.name, input: null });
				if (engine instanceof SqliteDurableEngine) {
					await expect.poll(async () => (await engine.getRunRecord(runId))?.status).toBe("suspended");
				}

				await expect(
					engine.sendSignal({
						runId,
						signal: "approval",
						key: "req-1",
						payload: { approved: "not-a-boolean" } as unknown as { approved: boolean; reviewer: string },
					}),
				).rejects.toBeInstanceOf(SignalValidationError);

				expect(await engine.getRun(runId)).toEqual({ status: "running" });

				const delivery = await engine.sendSignal({
					runId,
					signal: "approval",
					key: "req-1",
					payload: { approved: true, reviewer: "alice" },
				});
				expect(delivery).toBe("delivered");
				expect(await engine.waitForRun(runId)).toEqual({
					status: "completed",
					value: { approved: true, reviewer: "alice" },
				});
			}
		} finally {
			for (const engine of engines) await engine.close();
		}
	});

	it("accepts SignalDefinition directly in AgentRuntime.sendSignal and WorkflowHandle.signal", async () => {
		const workflow = defineWorkflow({
			name: "runtime-approval",
			signals: [ApprovalSignal],
			async run(wf) {
				const wake = await wf.waitForSignal<{ readonly approved: boolean; readonly reviewer: string }>("approval", [
					ApprovalSignal.key("req-2"),
				]);
				if (wake.kind !== "signal") throw new Error("timeout");
				return wake.value;
			},
		});

		const runtime = createRuntime({
			models: createModels(),
			workflows: [workflow],
		});
		try {
			const handle = await runtime.startWorkflow(workflow, null);
			await expect(handle.signal(ApprovalSignal, "req-2", { approved: true, reviewer: "" })).rejects.toBeInstanceOf(
				SignalValidationError,
			);

			const delivery = await runtime.sendSignal(handle.runId, ApprovalSignal, "req-2", {
				approved: false,
				reviewer: "bob",
			});
			expect(delivery).toBe("delivered");
			expect(await handle.result()).toEqual({
				status: "completed",
				value: { approved: false, reviewer: "bob" },
			});
		} finally {
			await runtime.close();
		}
	});

	it("invokes transforming signal validators once on consumption without double-parsing", async () => {
		const transformingValidator = {
			name: "numeric-string",
			parse(value: unknown): number {
				if (typeof value !== "string" || !/^\d+$/.test(value)) {
					throw new Error("expected numeric string");
				}
				return Number(value);
			},
		};
		const workflow = defineWorkflow({
			name: "transform-signal",
			signals: [transformingValidator],
			async run(wf) {
				const wake = await wf.waitForSignal<number>("amount", [{ signal: "numeric-string", key: "k" }]);
				if (wake.kind !== "signal") throw new Error("timeout");
				return wake.value * 2;
			},
		});

		const db = await openNodeSqliteDatabase(":memory:");
		const sqliteEngine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		const inProcessEngine = new InProcessEngine();
		const replayEngine = new ReplayTestEngine();
		const engines = [sqliteEngine, inProcessEngine, replayEngine] as const;

		try {
			for (const [index, engine] of engines.entries()) {
				engine.register({ workflows: [workflow], activities: {} });
				const runId = `tx-sig-${index}`;
				await engine.startRun({ runId, workflow: workflow.name, input: null });
				if (engine instanceof SqliteDurableEngine) {
					await expect.poll(async () => (await engine.getRunRecord(runId))?.status).toBe("suspended");
				}
				await expect(
					engine.sendSignal({ runId, signal: "numeric-string", key: "k", payload: 42 }),
				).rejects.toBeInstanceOf(SignalValidationError);
				expect(await engine.sendSignal({ runId, signal: "numeric-string", key: "k", payload: "21" })).toBe(
					"delivered",
				);
				expect(await engine.waitForRun(runId)).toEqual({ status: "completed", value: 42 });
			}
		} finally {
			for (const engine of engines) await engine.close();
		}
	});

	it("produces the same transformed signal value through both string and validator overloads on every engine", async () => {
		const plusOne = {
			name: "plus-one",
			version: 1,
			parse(value: unknown): number {
				if (typeof value !== "number" || !Number.isFinite(value)) {
					throw new Error("expected finite number");
				}
				return value + 1;
			},
		};
		const workflow = defineWorkflow({
			name: "plus-one-flow",
			signals: [plusOne],
			async run(wf) {
				const wake = await wf.waitForSignal<number>("inc", [{ signal: "plus-one", key: "k" }]);
				if (wake.kind !== "signal") throw new Error("timeout");
				return wake.value;
			},
		});

		const db = await openNodeSqliteDatabase(":memory:");
		const sqliteEngine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		const inProcessEngine = new InProcessEngine();
		const replayEngine = new ReplayTestEngine();

		const runtimes = [
			createRuntime({ models: createModels(), engine: inProcessEngine, workflows: [workflow] }),
			createRuntime({ models: createModels(), engine: sqliteEngine, workflows: [workflow] }),
			createRuntime({ models: createModels(), engine: replayEngine, workflows: [workflow] }),
		];

		try {
			for (const runtime of runtimes) {
				const byName = await runtime.startWorkflow(workflow, null);
				const byValidator = await runtime.startWorkflow(workflow, null);

				expect(await byName.signal("plus-one", "k", 21)).toBe("delivered");
				expect(await byValidator.signal(plusOne, "k", 21)).toBe("delivered");

				expect(await byName.result()).toEqual({ status: "completed", value: 22 });
				expect(await byValidator.result()).toEqual({ status: "completed", value: 22 });
			}
		} finally {
			for (const runtime of runtimes) await runtime.close();
		}
	});

	it("rejects unvalidated or malformed signals on a passive split SQLite API without failing the parked run", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-split-signals-"));
		const dbPath = join(dir, "split.sqlite");
		const plusOne = {
			name: "plus-one",
			version: 1,
			parse(value: unknown): number {
				if (typeof value !== "number") throw new Error("expected number");
				return value + 1;
			},
		};
		const approvalWf = defineWorkflow({
			name: "split-approval",
			signals: [ApprovalSignal, plusOne],
			async run(wf) {
				const approval = await wf.waitForSignal<{ readonly approved: boolean; readonly reviewer: string }>(
					"approval",
					[ApprovalSignal.key("req-1")],
				);
				if (approval.kind !== "signal") throw new Error("timeout");
				const bonus = await wf.waitForSignal<number>("bonus", [{ signal: "plus-one", key: "b-1" }]);
				if (bonus.kind !== "signal") throw new Error("timeout");
				return { ...approval.value, bonus: bonus.value };
			},
		});

		const workerDb = await openNodeSqliteDatabase(dbPath);
		const apiDb = await openNodeSqliteDatabase(dbPath);
		const worker = await SqliteDurableEngine.open(workerDb, { pollIntervalMs: 10, ownsDb: true });
		const passiveApi = await SqliteDurableEngine.open(apiDb, { worker: false, pollIntervalMs: 10, ownsDb: true });

		try {
			worker.register({ workflows: [approvalWf], activities: {} });
			await worker.startRun({ runId: "split-1", workflow: approvalWf.name, input: null });
			await expect.poll(async () => (await worker.getRunRecord("split-1"))?.status).toBe("suspended");

			await expect(
				passiveApi.sendSignal({
					runId: "split-1",
					signal: "approval",
					key: "req-1",
					payload: { approved: "bad-string", reviewer: "eve" },
				}),
			).rejects.toBeInstanceOf(SignalValidationError);

			await expect(
				passiveApi.sendSignal({
					runId: "split-1",
					signal: "approval",
					key: "req-1",
					payload: { approved: "bad-string", reviewer: "eve" } as unknown as {
						approved: boolean;
						reviewer: string;
					},
					validator: ApprovalSignal,
				}),
			).rejects.toBeInstanceOf(SignalValidationError);

			expect((await worker.getRunRecord("split-1"))?.status).toBe("suspended");

			expect(
				await passiveApi.sendSignal({
					runId: "split-1",
					signal: "approval",
					key: "req-1",
					payload: { approved: true, reviewer: "alice" },
					validator: ApprovalSignal,
				}),
			).toBe("delivered");

			expect(
				await passiveApi.sendSignal({
					runId: "split-1",
					signal: "plus-one",
					key: "b-1",
					payload: 21,
					validator: plusOne,
				}),
			).toBe("delivered");

			expect(await worker.waitForRun("split-1")).toEqual({
				status: "completed",
				value: { approved: true, reviewer: "alice", bonus: 22 },
			});
		} finally {
			await passiveApi.close();
			await worker.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("rejects waitForRun when aborted during its initial blocked database read while keeping the workflow alive", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, ownsDb: true });
		try {
			engine.register({
				workflows: [
					defineWorkflow({
						name: "parked-waiter",
						async run(wf) {
							const wake = await wf.waitForSignal<string>("go", [{ signal: "go", key: "k" }]);
							if (wake.kind !== "signal") throw new Error("timeout");
							return wake.value;
						},
					}),
				],
				activities: {},
			});
			await engine.startRun({ runId: "abort-first-read", workflow: "parked-waiter", input: null });
			await expect.poll(async () => (await engine.getRunRecord("abort-first-read"))?.status).toBe("suspended");

			const txEntered = Promise.withResolvers<void>();
			const releaseTx = Promise.withResolvers<void>();
			const heldTx = db.transaction(async () => {
				txEntered.resolve();
				await releaseTx.promise;
			});
			await txEntered.promise;

			const ac = new AbortController();
			const waiter = engine.waitForRun<string>("abort-first-read", ac.signal);
			ac.abort(new Error("caller disconnected"));

			await expect(waiter).rejects.toThrow("caller disconnected");

			releaseTx.resolve();
			await heldTx;

			expect((await engine.getRunRecord("abort-first-read"))?.status).toBe("suspended");
			expect(
				await engine.sendSignal({ runId: "abort-first-read", signal: "go", key: "k", payload: "approved" }),
			).toBe("delivered");
			expect(await engine.waitForRun<string>("abort-first-read")).toEqual({
				status: "completed",
				value: "approved",
			});
		} finally {
			await engine.close();
		}
	});

	it("rejects mismatched unversioned vs versioned signal validators symmetrically across engines", async () => {
		const strictV2 = defineSignal({
			name: "approval",
			version: 2,
			schema: Type.Object({ approved: Type.Boolean(), reviewer: Type.String({ minLength: 1 }) }),
		});
		const unversionedSpoof = {
			name: "approval",
			parse(value: unknown) {
				return value as { approved: boolean; reviewer: string };
			},
		};
		const wf = defineWorkflow({
			name: "v2-sig-wf",
			signals: [strictV2],
			async run(ctx) {
				const wake = await ctx.waitForSignal("a", [strictV2.key("k")]);
				return wake.kind === "signal" ? wake.value : null;
			},
		});

		const dir = mkdtempSync(join(tmpdir(), "tome-sig-ver-"));
		const dbPath = join(dir, "sig-ver.sqlite");
		const workerDb = await openNodeSqliteDatabase(dbPath);
		const apiDb = await openNodeSqliteDatabase(dbPath);
		const worker = await SqliteDurableEngine.open(workerDb, { pollIntervalMs: 10, ownsDb: true });
		const passive = await SqliteDurableEngine.open(apiDb, { worker: false, pollIntervalMs: 10, ownsDb: true });
		const inProc = new InProcessEngine();
		try {
			worker.register({ workflows: [wf], activities: {} });
			inProc.register({ workflows: [wf], activities: {} });
			await worker.startRun({ runId: "sv-sql", workflow: wf.name, input: null });
			await inProc.startRun({ runId: "sv-mem", workflow: wf.name, input: null });
			await expect.poll(async () => (await worker.getRunRecord("sv-sql"))?.status).toBe("suspended");

			await expect(
				passive.sendSignal({
					runId: "sv-sql",
					signal: "approval",
					key: "k",
					payload: { approved: true, reviewer: "alice" },
					validator: unversionedSpoof,
				}),
			).rejects.toBeInstanceOf(SignalValidationError);

			await expect(
				inProc.sendSignal({
					runId: "sv-mem",
					signal: "approval",
					key: "k",
					payload: { approved: true, reviewer: "alice" },
					validator: unversionedSpoof,
				}),
			).rejects.toBeInstanceOf(SignalValidationError);

			expect(
				await passive.sendSignal({
					runId: "sv-sql",
					signal: "approval",
					key: "k",
					payload: { approved: true, reviewer: "alice" },
					validator: strictV2,
				}),
			).toBe("delivered");
			expect(await worker.waitForRun("sv-sql")).toEqual({
				status: "completed",
				value: { approved: true, reviewer: "alice" },
			});
		} finally {
			await passive.close();
			await worker.close();
			await inProc.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

it("retries a failed alarm publication without losing its due time", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const errors: unknown[] = [];
	const wakes: EngineWakeSchedule[] = [];
	const failure = new Error("Alarm host temporarily unavailable");
	let fail = true;
	const engine = await SqliteDurableEngine.open(db, {
		ownsDb: true,
		hostTimers: false,
		now: () => 1000,
		onError: (error) => errors.push(error),
		onWake: async (wake) => {
			if (fail) throw failure;
			wakes.push(wake);
		},
	});
	try {
		engine.register({ workflows: [{ name: "scheduled", run: async () => null }], activities: {} });
		await engine.createSchedule({
			scheduleId: "next",
			workflow: "scheduled",
			input: null,
			spec: { kind: "interval", everyMs: 500 },
		});
		await expect.poll(() => errors.length).toBeGreaterThan(0);
		expect(errors).toContain(failure);
		await expect(engine.drive()).rejects.toBe(failure);
		fail = false;
		expect(await engine.drive()).toMatchObject({ at: 1500 });
		expect(wakes.at(-1)?.at).toBe(1500);
	} finally {
		fail = false;
		await engine.close();
	}
});

it("shares an in-flight scan and one follow-up across concurrent alarm deliveries", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const engine = await SqliteDurableEngine.open(db, { hostTimers: false, ownsDb: true });
	try {
		engine.register({ workflows: [{ name: "flush", run: async () => "ok" }], activities: {} });
		const read = db.all.bind(db);
		const reads = vi.spyOn(db, "all");
		await engine.drive();
		expect(reads).toHaveBeenCalledTimes(1);
		reads.mockClear();
		const deliver = () => Array.from({ length: 12 }, () => engine.drive());
		const deliveries = deliver();
		await Promise.all(deliveries);
		expect(reads).toHaveBeenCalledTimes(1);

		reads.mockClear();
		reads.mockImplementationOnce((sql, ...params) => {
			deliveries.push(...deliver());
			return read(sql, ...params);
		});
		await engine.drive();
		expect(deliveries).toHaveLength(24);
		expect(await Promise.all(deliveries)).toEqual(deliveries.map(() => ({ active: false })));
		expect(reads).toHaveBeenCalledTimes(2);
	} finally {
		await engine.close();
	}
});
