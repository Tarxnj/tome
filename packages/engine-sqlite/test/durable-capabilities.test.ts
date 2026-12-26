import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, defineExtension, defineTool, SqliteConversationStore, ToolResultEntry } from "@tome/agent";
import type { EngineJsonValue, WorkflowDefinition } from "@tome/agent/engine";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("SqliteDurableEngine full capabilities", () => {
	it("serializes runs sharing a concurrencyKey while running distinct keys in parallel", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15, concurrency: 8 });
		try {
			const activeByKey = new Map<string, number>();
			const maxByKey = new Map<string, number>();
			let totalActive = 0;
			let maxTotal = 0;
			const parallelGate = Promise.withResolvers<void>();

			const wf: WorkflowDefinition<{ key: string }, string> = {
				name: "concurrency.wf",
				async run(ctx, input) {
					return (await ctx.step("work", "work", input)) as string;
				},
			};

			engine.register({
				workflows: [wf],
				activities: {
					work: async ({ key }: { key: string }) => {
						const nextKey = (activeByKey.get(key) ?? 0) + 1;
						activeByKey.set(key, nextKey);
						maxByKey.set(key, Math.max(maxByKey.get(key) ?? 0, nextKey));
						totalActive++;
						maxTotal = Math.max(maxTotal, totalActive);
						if (totalActive >= 2) parallelGate.resolve();
						await Promise.race([parallelGate.promise, new Promise((r) => setTimeout(r, 30))]);
						activeByKey.set(key, expectPresent(activeByKey.get(key)) - 1);
						totalActive--;
						return `done:${key}`;
					},
				},
			});

			await engine.startRun({
				runId: "k1-a",
				workflow: "concurrency.wf",
				concurrencyKey: "conv:1",
				input: { key: "k1" },
			});
			await engine.startRun({
				runId: "k1-b",
				workflow: "concurrency.wf",
				concurrencyKey: "conv:1",
				input: { key: "k1" },
			});
			await engine.startRun({
				runId: "k2-a",
				workflow: "concurrency.wf",
				concurrencyKey: "conv:2",
				input: { key: "k2" },
			});

			const outcomes = await Promise.all([
				engine.waitForRun("k1-a"),
				engine.waitForRun("k1-b"),
				engine.waitForRun("k2-a"),
			]);
			expect(outcomes.every((o) => o.status === "completed")).toBe(true);
			expect(maxByKey.get("k1")).toBe(1);
			expect(maxTotal).toBe(2);
		} finally {
			await engine.close();
		}
	});

	it("resumes sleeping and signal-parked workflows across engine close and reopen without re-running prior steps", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-engine-resume-"));
		const dbPath = join(dir, "engine.sqlite");
		const startedAt = 10_000;
		const napMs = 40;
		let beforeCount = 0;
		let afterCount = 0;

		const buildWf = (): WorkflowDefinition<Record<string, never>, { token: string; signal: EngineJsonValue }> => ({
			name: "resume.wf",
			async run(ctx) {
				const token = (await ctx.step("before", "before", null)) as string;
				const now = await ctx.now("t0");
				await ctx.sleepUntil("nap", now + napMs);
				const wake = await ctx.waitForSignal("wait-go", [{ signal: "go", key: "k" }]);
				const done = (await ctx.step("after", "after", { token })) as string;
				return { token: done, signal: wake };
			},
		});

		const activities = {
			before: async () => {
				beforeCount++;
				return "tok-1";
			},
			after: async ({ token }: { token: string }) => {
				afterCount++;
				return `${token}:ok`;
			},
		};

		try {
			const engine1 = await openNodeSqliteEngine(dbPath, { now: () => startedAt });
			try {
				engine1.register({ workflows: [buildWf()], activities });
				await engine1.startRun({ runId: "res-1", workflow: "resume.wf", input: {} });
				await expect
					.poll(() => engine1.getRunRecord("res-1"), { timeout: 10_000 })
					.toMatchObject({
						status: "suspended",
						wakeAt: startedAt + napMs,
					});
				expect(beforeCount).toBe(1);
			} finally {
				await engine1.close();
			}

			const engine2 = await openNodeSqliteEngine(dbPath, { now: () => startedAt + napMs });
			try {
				engine2.register({ workflows: [buildWf()], activities });
				await expect
					.poll(() => engine2.getRunRecord("res-1"), { timeout: 10_000 })
					.toMatchObject({
						status: "suspended",
						waitingSignals: [{ signal: "go", key: "k" }],
					});
				expect(afterCount).toBe(0);

				expect(await engine2.sendSignal({ runId: "res-1", signal: "go", key: "k", payload: { ok: 1 } })).toBe(
					"delivered",
				);
				const out = await engine2.waitForRun<{ token: string; signal: EngineJsonValue }>("res-1");
				expect(out).toEqual({
					status: "completed",
					value: {
						token: "tok-1:ok",
						signal: { kind: "signal", signal: "go", key: "k", value: { ok: 1 } },
					},
				});
				expect(beforeCount).toBe(1);
				expect(afterCount).toBe(1);
			} finally {
				await engine2.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("supports durable activity retries, heartbeats, operator history inspection, requeueFailedRun, and purgeSettledRuns", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			let flakyAttempts = 0;
			let failOnce = true;

			const wf: WorkflowDefinition<Record<string, never>, string> = {
				name: "ops.wf",
				async run(ctx) {
					const a = (await ctx.step("flaky", "flaky", null, {
						retry: { maxAttempts: 3, initialDelayMs: 15, backoffCoefficient: 1 },
					})) as string;
					const b = (await ctx.step("gate", "gate", a)) as string;
					return b;
				},
			};

			engine.register({
				workflows: [wf],
				activities: {
					flaky: async (_input, actCtx) => {
						flakyAttempts++;
						actCtx.heartbeat?.({ attempt: actCtx.attempt });
						if (flakyAttempts < 3) throw new Error(`transient-${flakyAttempts}`);
						return "flaky-ok";
					},
					gate: async (val: string) => {
						if (failOnce) {
							failOnce = false;
							throw new Error("fatal-first-run");
						}
						return `${val}:requeued-ok`;
					},
				},
			});

			await engine.startRun({ runId: "ops-1", workflow: "ops.wf", input: {} });
			const first = await engine.waitForRun("ops-1");
			expect(first.status).toBe("failed");
			expect(flakyAttempts).toBe(3);

			const history = await engine.getRunHistory("ops-1");
			expect(history.some((e) => e.stepKey === "step:flaky" && e.status === "ok")).toBe(true);
			expect(history.some((e) => e.stepKey === "step:gate" && e.status === "err")).toBe(true);

			const record = await engine.getRunRecord("ops-1");
			expect(record?.heartbeat).toEqual({ attempt: 3 });

			expect(await engine.requeueFailedRun("ops-1")).toBe(true);
			const second = await engine.waitForRun<string>("ops-1");
			expect(second).toEqual({ status: "completed", value: "flaky-ok:requeued-ok" });
			expect(flakyAttempts).toBe(3);

			const listed = await engine.listRuns({ status: "completed", workflow: "ops.wf" });
			expect(listed.items.map((r) => r.runId)).toEqual(["ops-1"]);

			const purged = await engine.purgeSettledRuns({ statuses: ["completed"] });
			expect(purged).toBe(1);
			expect(await engine.getRun("ops-1")).toBeUndefined();
		} finally {
			await engine.close();
		}
	});

	it("runs full AgentRuntime sharing ONE SQLite file for both ConversationStore and SqliteDurableEngine", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-shared-db-"));
		const dbPath = join(dir, "tome.sqlite");
		try {
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();

			const approveTool = defineTool({
				name: "release",
				description: "Release after approval signal",
				parameters: Type.Object({ tag: Type.String() }),
				replay: "safe",
				async execute({ tag }, api) {
					if (!api.wake) {
						return {
							kind: "sleep",
							signals: [{ signal: "release.go", key: tag }],
							checkpoint: { tag },
						};
					}
					return { output: [{ type: "text", text: `released:${tag}` }] };
				},
			});

			scripted.setResponses([
				fauxAssistantMessage([fauxToolCall("release", { tag: "v1.0" }, { id: "c-rel" })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage("Release v1.0 completed."),
			]);

			const store = await openNodeSqliteStore(dbPath);
			const engine = await openNodeSqliteEngine(dbPath, { pollIntervalMs: 15 });
			const runtime = createRuntime({
				models,
				store,
				engine,
				extensions: [defineExtension({ name: "rel", tools: [approveTool] })],
				ownsStore: true,
				ownsEngine: true,
			});

			const parked = Promise.withResolvers<string>();
			runtime.subscribe((e) => {
				if (e.type === "tool_parked") parked.resolve(e.runId);
			});

			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const handle = await conv.submit({ type: "input", content: "Ship v1.0" });
				const runId = await parked.promise;
				expect(await runtime.sendSignal(runId, "release.go", "v1.0", { by: "ops" })).toBe("delivered");
				expect(await runtime.sendSignal(runId, "release.go", "v1.0", { by: "dup" })).toBe("duplicate");

				const settled = await handle.wait();
				expect(settled.status).toBe("done");
				const toolEntries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
				expect(toolEntries).toHaveLength(1);
			} finally {
				await runtime.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("shares a single NodeSqliteDatabase handle cleanly between SqliteConversationStore and SqliteDurableEngine", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		try {
			const store = await SqliteConversationStore.open(db);
			const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 15, ownsDb: false });
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			scripted.setResponses([fauxAssistantMessage("Single handle works.")]);

			const runtime = createRuntime({
				models,
				store,
				engine,
				ownsStore: false,
				ownsEngine: true,
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const result = await conv.prompt("Hello");
				expect(result.submission.status).toBe("done");
			} finally {
				await runtime.close();
			}
		} finally {
			await db.close();
		}
	});

	it("resolves handle.wait() and waitForIdle() via store polling when another runtime executes the workflow", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-split-runtime-"));
		const dbPath = join(dir, "shared.sqlite");
		try {
			const scripted = fauxProvider();
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			scripted.setResponses([fauxAssistantMessage("Handled by worker runtime.")]);

			const apiStore = await openNodeSqliteStore(dbPath);
			const apiEngine = await openNodeSqliteEngine(dbPath, { worker: false, pollIntervalMs: 15 });
			const workerStore = await openNodeSqliteStore(dbPath);
			const workerEngine = await openNodeSqliteEngine(dbPath, { worker: true, pollIntervalMs: 15, concurrency: 4 });

			const apiRuntime = createRuntime({
				models: createModels(),
				store: apiStore,
				engine: apiEngine,
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 15,
			});
			const workerRuntime = createRuntime({
				models,
				store: workerStore,
				engine: workerEngine,
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 15,
			});

			try {
				const convOnApi = await apiRuntime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const handle = await convOnApi.submit({ type: "input", content: "Cross-runtime check" });
				const [settled] = await Promise.all([handle.wait(), convOnApi.waitForIdle()]);
				expect(settled.status).toBe("done");
				const entries = (await convOnApi.entries({}, 50)).items;
				expect(entries.length).toBeGreaterThanOrEqual(2);
			} finally {
				await apiRuntime.close();
				await workerRuntime.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("supports parallel parked tools waking in reverse order and aborting parked parallel tools cleanly", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const starts: string[] = [];
		const cancels: string[] = [];

		const gateTool = defineTool({
			name: "wait_gate",
			description: "Parks on a named gate",
			parameters: Type.Object({ gate: Type.String() }),
			replay: "safe",
			executionMode: "parallel",
			async execute({ gate }, api) {
				if (!api.wake) {
					starts.push(gate);
					return {
						kind: "sleep",
						signals: [{ signal: "gate.open", key: gate }],
						checkpoint: { gate },
					};
				}
				return { output: [{ type: "text", text: `opened:${gate}` }] };
			},
			async cancel(_params, api) {
				cancels.push((api.checkpoint as { gate: string }).gate);
			},
		});

		const runtime = createRuntime({
			models,
			store,
			engine,
			extensions: [defineExtension({ name: "gates", tools: [gateTool] })],
			ownsStore: true,
			ownsEngine: true,
		});

		try {
			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("wait_gate", { gate: "A" }, { id: "call-a" }),
						fauxToolCall("wait_gate", { gate: "B" }, { id: "call-b" }),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Both gates opened."),
			]);

			const conv1 = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle1 = await conv1.submit({ type: "input", content: "Open A and B" });

			await new Promise((r) => setTimeout(r, 60));
			expect(starts.sort()).toEqual(["A", "B"]);

			expect(await runtime.sendSignal(expectPresent(handle1.runId), "gate.open", "B", { ok: true })).toBe(
				"delivered",
			);
			await new Promise((r) => setTimeout(r, 40));
			expect(await runtime.sendSignal(expectPresent(handle1.runId), "gate.open", "A", { ok: true })).toBe(
				"delivered",
			);

			const out1 = await handle1.wait();
			expect(out1.status).toBe("done");
			expect(starts).toHaveLength(2);

			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall("wait_gate", { gate: "C" }, { id: "call-c" }),
						fauxToolCall("wait_gate", { gate: "D" }, { id: "call-d" }),
					],
					{ stopReason: "toolUse" },
				),
			]);
			const conv2 = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle2 = await conv2.submit({ type: "input", content: "Open C and D then cancel" });
			await new Promise((r) => setTimeout(r, 60));
			await conv2.abort();
			const out2 = await handle2.wait();
			expect(out2.status).toBe("unanswered");
			expect(cancels.sort()).toEqual(["C", "D"]);
		} finally {
			await runtime.close();
		}
	});

	it("handles Promise.race over waitForChild without trapping subsequent nonCancellable settlement, and keeps retry backoff transparent to try/catch", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			let retryCalls = 0;
			const fastChild: WorkflowDefinition<Record<string, never>, string> = {
				name: "child.fast",
				async run() {
					return "fast-winner";
				},
			};
			const slowChild: WorkflowDefinition<Record<string, never>, string> = {
				name: "child.slow",
				async run(ctx) {
					await ctx.waitForSignal("never", [{ signal: "never", key: "k" }]);
					return "slow";
				},
			};
			const raceParent: WorkflowDefinition<Record<string, never>, { winner: string; retried: string }> = {
				name: "parent.race",
				async run(ctx) {
					const fast = await ctx.startChild<Record<string, never>, string>("fast", {
						runId: `${ctx.runId}:fast`,
						workflow: "child.fast",
						input: {},
						parentClosePolicy: "cancel",
					});
					const slow = await ctx.startChild<Record<string, never>, string>("slow", {
						runId: `${ctx.runId}:slow`,
						workflow: "child.slow",
						input: {},
						parentClosePolicy: "cancel",
					});
					const first = await Promise.race([fast.result(), slow.result()]);
					await slow.cancel("not needed");

					let retried = "caught-wrongly";
					try {
						retried = (await ctx.step("retry-me", "flaky", null, {
							retry: { maxAttempts: 3, initialDelayMs: 15, backoffCoefficient: 1 },
						})) as string;
					} catch {
						retried = "caught-wrongly";
					}

					const finalTag = await ctx.nonCancellable(async () => {
						return (await ctx.step(
							"finalize",
							"finalize",
							first.status === "completed" ? first.value : "none",
						)) as string;
					});
					return { winner: finalTag, retried };
				},
			};

			engine.register({
				workflows: [fastChild, slowChild, raceParent],
				activities: {
					flaky: async () => {
						retryCalls++;
						if (retryCalls < 3) throw new Error("try-again");
						return "retried-ok";
					},
					finalize: async (v: string) => `final:${v}`,
				},
			});

			await engine.startRun({ runId: "race-1", workflow: "parent.race", input: {} });
			const outcome = await engine.waitForRun<{ winner: string; retried: string }>("race-1");
			expect(outcome).toEqual({
				status: "completed",
				value: { winner: "final:fast-winner", retried: "retried-ok" },
			});
			expect(retryCalls).toBe(3);
			expect((await engine.getRun("race-1:slow"))?.status).toBe("cancelled");
		} finally {
			await engine.close();
		}
	});

	it("fails poison-pill runs after exceeding maxReclaims and resets reclaimCount on manual requeueFailedRun", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-poison-"));
		const dbPath = join(dir, "poison.sqlite");
		const db = await openNodeSqliteDatabase(dbPath);
		const engine = await SqliteDurableEngine.open(db, {
			worker: false,
			maxReclaims: 2,
			leaseMs: 500,
			ownsDb: false,
		});
		try {
			const wf: WorkflowDefinition<Record<string, never>, string> = {
				name: "poison.wf",
				async run(ctx) {
					return (await ctx.step("s1", "noop", null)) as string;
				},
			};
			engine.register({ workflows: [wf], activities: { noop: async () => "ok" } });
			await engine.startRun({ runId: "poison-1", workflow: "poison.wf", input: {} });

			for (let i = 1; i <= 3; i++) {
				await db.run(
					`UPDATE tome_engine_runs
					 SET status = 'running', lease_owner = ?, lease_expires_at = ?, updated_at = ?
					 WHERE run_id = 'poison-1'`,
					`dead-worker-${i}`,
					Date.now() - 1_000,
					Date.now(),
				);
				const reclaimed = await engine.recover();
				expect(reclaimed).toBe(1);
				const rec = await engine.getRunRecord("poison-1");
				expect(rec?.reclaimCount).toBe(i);
				if (i <= 2) {
					expect(rec?.status).toBe("queued");
				} else {
					expect(rec?.status).toBe("failed");
					expect(rec?.outcome).toMatchObject({
						status: "failed",
						error: { code: "RESTART_LIMIT" },
					});
				}
			}

			expect(await engine.requeueFailedRun("poison-1")).toBe(true);
			const reset = await engine.getRunRecord("poison-1");
			expect(reset?.status).toBe("queued");
			expect(reset?.reclaimCount).toBe(0);
		} finally {
			await engine.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("waits for remote worker tool.cancel and abortCleanup before returning from conversation.abort() in split-worker mode", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-split-abort-"));
		const dbPath = join(dir, "split-abort.sqlite");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let cancelFinished = false;
		const parked = Promise.withResolvers<void>();

		const parkTool = defineTool({
			name: "remote_park",
			description: "Parks and takes 60ms to cancel",
			parameters: Type.Object({}),
			replay: "safe",
			async execute() {
				return { kind: "sleep", signals: [{ signal: "never", key: "k" }], checkpoint: { tag: "c" } };
			},
			async cancel() {
				await new Promise((r) => setTimeout(r, 60));
				cancelFinished = true;
			},
		});

		const ext = defineExtension({ name: "remote-park", tools: [parkTool] });
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("remote_park", {}, { id: "rp-1" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Clean follow-up answer."),
		]);

		const workerDb = await openNodeSqliteDatabase(dbPath);
		const workerStore = await SqliteConversationStore.open(workerDb);
		const workerEngine = await SqliteDurableEngine.open(workerDb, {
			workerId: "worker-proc",
			worker: true,
			pollIntervalMs: 15,
			ownsDb: false,
		});
		const workerRuntime = createRuntime({
			models,
			store: workerStore,
			engine: workerEngine,
			extensions: [ext],
		});
		workerRuntime.subscribe((e) => {
			if (e.type === "tool_parked") parked.resolve();
		});

		const apiDb = await openNodeSqliteDatabase(dbPath);
		const apiStore = await SqliteConversationStore.open(apiDb);
		const apiEngine = await SqliteDurableEngine.open(apiDb, {
			workerId: "api-proc",
			worker: false,
			pollIntervalMs: 15,
			ownsDb: false,
		});
		const apiRuntime = createRuntime({
			models,
			store: apiStore,
			engine: apiEngine,
			extensions: [ext],
		});

		try {
			const conv = await apiRuntime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Start remote park" });
			await parked.promise;

			await conv.abort("cancel from api process");
			expect(cancelFinished).toBe(true);
			const settled = await handle.wait();
			expect(settled.status).toBe("unanswered");
			expect(settled.settlement).toMatchObject({ status: "unanswered", reason: "aborted" });

			const next = await conv.prompt("Follow-up after clean abort");
			expect(next.submission.status).toBe("done");
			expect(next.answer?.content).toEqual([{ type: "text", text: "Clean follow-up answer." }]);
		} finally {
			await apiRuntime.close();
			await workerRuntime.close();
			await apiEngine.close();
			await workerEngine.close();
			await apiDb.close();
			await workerDb.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("fences in-pass writes by lease epoch, protects children of active parents during purge, serializes concurrencyKey across suspensions, reclaims own leases with forceReclaimAll, and aborts nonCancellable on close", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-engine-audit-"));
		const dbPath = join(dir, "audit.sqlite");
		const dbA = await openNodeSqliteDatabase(dbPath);
		const dbB = await openNodeSqliteDatabase(dbPath);
		const engineA = await SqliteDurableEngine.open(dbA, {
			workerId: "worker-a",
			leaseMs: 80,
			pollIntervalMs: 15,
			ownsDb: false,
		});
		const engineB = await SqliteDurableEngine.open(dbB, {
			workerId: "worker-b",
			leaseMs: 80,
			pollIntervalMs: 15,
			ownsDb: false,
		});

		try {
			const order: string[] = [];
			const run1Suspended = Promise.withResolvers<void>();
			const concWf: WorkflowDefinition<{ readonly id: string; readonly wait?: boolean }, string> = {
				name: "conc.suspend",
				async run(ctx, input) {
					await ctx.step("enter", "record", `${input.id}:enter`);
					if (input.wait) {
						run1Suspended.resolve();
						await ctx.waitForSignal("gate", [{ signal: "go", key: "1" }]);
					}
					await ctx.step("exit", "record", `${input.id}:exit`);
					return input.id;
				},
			};
			const childWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "child.quick",
				async run() {
					return "child-ok";
				},
			};
			const parentPurgeWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "parent.purge",
				async run(ctx) {
					const child = await ctx.startChild<Record<string, never>, string>("spawn", {
						runId: `${ctx.runId}:child`,
						workflow: "child.quick",
						input: {},
					});
					await ctx.waitForSignal("resume-parent", [{ signal: "resume", key: "p" }]);
					const out = await child.result();
					if (out.status !== "completed") throw new Error("Child missing");
					return out.value;
				},
			};
			const recordAct = {
				record: async (label: unknown) => {
					order.push(String(label));
					return String(label);
				},
			};
			engineA.register({ workflows: [concWf, childWf, parentPurgeWf], activities: recordAct });
			engineB.register({ workflows: [concWf, childWf, parentPurgeWf], activities: recordAct });

			await engineA.startRun({
				runId: "c-1",
				workflow: "conc.suspend",
				concurrencyKey: "k-shared",
				input: { id: "1", wait: true },
			});
			await run1Suspended.promise;
			await engineA.startRun({
				runId: "c-2",
				workflow: "conc.suspend",
				concurrencyKey: "k-shared",
				input: { id: "2" },
			});
			await new Promise((r) => setTimeout(r, 60));
			expect(order).toEqual(["1:enter"]);

			await engineA.sendSignal({ runId: "c-1", signal: "go", key: "1", payload: true });
			const [o1, o2] = await Promise.all([engineA.waitForRun("c-1"), engineA.waitForRun("c-2")]);
			expect(o1.status).toBe("completed");
			expect(o2.status).toBe("completed");
			expect(order).toEqual(["1:enter", "1:exit", "2:enter", "2:exit"]);

			await engineA.startRun({ runId: "p-purge", workflow: "parent.purge", input: {} });
			await new Promise((r) => setTimeout(r, 60));
			const childDone = await engineA.waitForRun("p-purge:child");
			expect(childDone.status).toBe("completed");
			const purgedWhileParentActive = await engineA.purgeSettledRuns({ statuses: ["completed"] });
			expect(purgedWhileParentActive).toBe(2);
			expect(await engineA.getRun("p-purge:child")).toEqual({ status: "completed", value: "child-ok" });
			await engineA.sendSignal({ runId: "p-purge", signal: "resume", key: "p", payload: true });
			expect(await engineA.waitForRun("p-purge")).toEqual({ status: "completed", value: "child-ok" });
			expect(await engineA.purgeSettledRuns({ statuses: ["completed"] })).toBe(2);

			const now = Date.now();
			await dbA.run(
				`INSERT INTO tome_engine_runs (run_id, workflow, version, status, input_json, lease_owner, lease_expires_at, lease_epoch, cancel_requested, created_at, updated_at)
				 VALUES ('stale-own', 'child.quick', 1, 'running', '{}', 'worker-a', ?, 1, 0, ?, ?)`,
				now + 60_000,
				now,
				now,
			);
			const forced = await engineA.recover({ forceReclaimAll: true });
			expect(forced).toBe(1);
			expect(await engineA.waitForRun("stale-own")).toEqual({ status: "completed", value: "child-ok" });

			const closeStarted = Promise.withResolvers<void>();
			let cleanupAbortedOnClose = false;
			const closeWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "noncancel.close",
				async run(ctx) {
					await ctx.nonCancellable(async () => {
						await ctx.step("hang", "hangUntilAbort", null);
					});
					return "done";
				},
			};
			engineA.register({
				workflows: [closeWf],
				activities: {
					hangUntilAbort: async (_in, actCtx) => {
						closeStarted.resolve();
						await new Promise<void>((_, reject) => {
							actCtx.signal.addEventListener(
								"abort",
								() => {
									cleanupAbortedOnClose = true;
									reject(actCtx.signal.reason ?? new Error("aborted"));
								},
								{ once: true },
							);
						});
						return null;
					},
				},
			});
			await engineA.startRun({ runId: "nc-close", workflow: "noncancel.close", input: {} });
			await closeStarted.promise;
			await engineA.close();
			expect(cleanupAbortedOnClose).toBe(true);
		} finally {
			await engineA.close();
			await engineB.close();
			await dbA.close();
			await dbB.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("reconciles conversations settled by RESTART_LIMIT without wedging prompt() or follow-ups", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-restart-reconcile-"));
		const dbPath = join(dir, "reconcile.sqlite");
		const db = await openNodeSqliteDatabase(dbPath);
		const store = await SqliteConversationStore.open(db);
		const engine = await SqliteDurableEngine.open(db, {
			workerId: "reconcile-w1",
			worker: false,
			maxReclaims: 1,
			pollIntervalMs: 15,
			ownsDb: false,
		});
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const runtime = createRuntime({
			models,
			store,
			engine,
			pollIntervalMs: 15,
			orphanGraceMs: 0,
			ownsStore: false,
			ownsEngine: false,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const handle = await conv.submit({ type: "input", content: "Will hit restart limit" });
			const runId = expectPresent(handle.runId);

			const now = Date.now();
			await db.run(
				`UPDATE tome_engine_runs
				 SET status = 'running', lease_owner = 'dead-worker', lease_expires_at = ?, reclaim_count = 1
				 WHERE run_id = ?`,
				now - 1_000,
				runId,
			);
			await engine.recover();
			expect(await engine.getRun(runId)).toMatchObject({ status: "failed", error: { code: "RESTART_LIMIT" } });

			const settled = await handle.wait();
			expect(settled.status).toBe("unanswered");
			expect(settled.settlement).toMatchObject({ status: "unanswered", reason: "failed" });
			expect(await store.getActiveRun(conv.id)).toBeUndefined();
		} finally {
			await runtime.close();
			await engine.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
