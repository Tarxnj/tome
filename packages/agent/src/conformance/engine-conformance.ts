import assert from "node:assert/strict";
import { withCleanup } from "../execution/cleanup.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import type { DurableEngine, EngineJsonValue, WorkflowDefinition } from "@tome/core/engine";
import { waitForAnyChild } from "../execution/child-runs.ts";
import { defineExtension, defineTool } from "../extensions/agent-definitions.ts";
import { createRuntime } from "../runtime/create-runtime.ts";

// A single run can require many durable writes. Keep the test watchdog separate from workflow deadlines.
const runCompletionTimeoutMs = 15_000;

export interface EngineConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly it: (name: string, test: () => Promise<void>) => unknown;
}

export function registerEngineConformance(
	runner: EngineConformanceRunner,
	name: string,
	withEngine: (use: (engine: DurableEngine) => Promise<void>) => Promise<void>,
): void {
	runner.describe(name, () => {
		runner.it("rejects invalid registration batches without replacing working definitions", async () => {
			await withEngine(async (engine) => {
				const workflow: WorkflowDefinition = {
					name: "registration",
					async run(ctx) {
						return ctx.step("read", "__proto__", null);
					},
				};
				engine.register({ workflows: [workflow], activities: { ["__proto__"]: async () => "original" } });
				const signal = { name: "event", parse: (value: unknown) => String(value).toUpperCase() };
				const replacement: WorkflowDefinition = {
					...workflow,
					signals: [signal],
					async run(ctx) {
						const wake = await ctx.waitForSignal("ready", [{ signal: "event", key: "next" }]);
						assert.equal(wake.kind, "signal");
						return wake.value;
					},
				};
				for (const invalid of [{ version: 0 }, { signals: [signal, signal] }]) {
					await assert.rejects(
						async () =>
							engine.register({
								workflows: [replacement, { ...workflow, name: "invalid", ...invalid }],
								activities: {},
							}),
						/version must be a positive integer|duplicate signal/,
					);
				}
				await engine.startRun({ runId: "registry", workflow: workflow.name, input: null });
				assert.deepEqual(await engine.waitForRun("registry", AbortSignal.timeout(runCompletionTimeoutMs)), {
					status: "completed",
					value: "original",
				});
				engine.register({ workflows: [replacement], activities: {} });
				await engine.startRun({ runId: "updated", workflow: workflow.name, input: null });
				await engine.sendSignal({ runId: "updated", signal: "event", key: "next", payload: "changed" });
				assert.deepEqual(await engine.waitForRun("updated", AbortSignal.timeout(runCompletionTimeoutMs)), {
					status: "completed",
					value: "CHANGED",
				});
			});
		});

		runner.it("rejects invalid step options before calling the activity", async () => {
			await withEngine(async (engine) => {
				let calls = 0;
				const workflow: WorkflowDefinition = {
					name: "step-options",
					async run(ctx) {
						const invalid = [
							{ timeoutMs: -1 },
							{ heartbeatTimeoutMs: -1 },
							{ retry: { maxAttempts: 1.5 } },
							{ retry: { initialDelayMs: -1 } },
							{ retry: { maxDelayMs: -1 } },
							{ retry: { backoffCoefficient: -1 } },
						];
						for (const [index, options] of invalid.entries()) {
							try {
								await ctx.step(String(index), "write", null, options);
								return index;
							} catch (error) {
								if (!(error instanceof RangeError)) throw error;
							}
						}
						return "rejected";
					},
				};
				engine.register({ workflows: [workflow], activities: { write: async () => ++calls } });
				await engine.startRun({ runId: "options", workflow: workflow.name, input: null });
				assert.deepEqual(await engine.waitForRun("options", AbortSignal.timeout(runCompletionTimeoutMs)), {
					status: "completed",
					value: "rejected",
				});
				assert.equal(calls, 0);
			});
		});

		runner.it("runs deterministic workflows with named JSON activities and idempotent startRun", async () => {
			await withEngine(async (engine) => {
				let stepCalls = 0;
				const wf: WorkflowDefinition<{ value: number }, { doubled: number; id: string }> = {
					name: "math.double",
					version: 1,
					async run(wfCtx, input) {
						const id = await wfCtx.uuid("req-id");
						const a = await wfCtx.step("s1", "add", { a: input.value, b: input.value });
						assert.ok(typeof a === "number");
						return { doubled: a, id };
					},
				};
				engine.register({
					workflows: [wf],
					activities: {
						add: async (input: { a: number; b: number }) => {
							stepCalls++;
							return input.a + input.b;
						},
					},
				});

				const start = (value: number) => engine.startRun({ runId: "run-1", workflow: wf.name, input: { value } });
				const starts = await Promise.all(Array.from({ length: 8 }, (_, index) => start(21 + index)));
				assert.equal(starts.filter((result) => result.created).length, 1);
				const winner = starts.findIndex((result) => result.created);
				for (const [index, receipt] of starts.entries()) {
					assert.equal(receipt.runId, "run-1");
					assert.equal(receipt.created, index === winner);
				}
				assert.equal((await start(99)).created, false);

				const outcome = await engine.waitForRun<{ doubled: number; id: string }>(
					"run-1",
					AbortSignal.timeout(runCompletionTimeoutMs),
				);
				assert.equal(outcome.status, "completed");

				assert.equal(outcome.value.doubled, (21 + winner) * 2);
				assert.equal(typeof outcome.value.id, "string");
				assert.equal(stepCalls, 1);
			});
		});

		runner.it("buffers pre-delivered signals, deduplicates keys, and handles wait timeouts", async () => {
			await withEngine(async (engine) => {
				const gate = Promise.withResolvers<void>();
				const wf: WorkflowDefinition<Record<string, never>, { first: EngineJsonValue; second: EngineJsonValue }> = {
					name: "sig.test",
					version: 1,
					async run(wfCtx) {
						await wfCtx.step("wait-gate", "gate", null);
						const first = await wfCtx.waitForSignal("w1", [{ signal: "approve", key: "k1" }]);
						const now = await wfCtx.now("now-1");
						const second = await wfCtx.waitForSignal("w2", [{ signal: "never", key: "k2" }], {
							deadlineMs: now + 20,
						});
						return { first, second };
					},
				};
				engine.register({
					workflows: [wf],
					activities: {
						gate: async () => {
							await gate.promise;
							return null;
						},
					},
				});

				await engine.startRun({ runId: "sig-1", workflow: "sig.test", input: {} });
				assert.equal(
					await engine.sendSignal({ runId: "sig-1", signal: "approve", key: "k1", payload: { ok: true } }),
					"delivered",
				);
				assert.equal(
					await engine.sendSignal({ runId: "sig-1", signal: "approve", key: "k1", payload: { ok: false } }),
					"duplicate",
				);
				gate.resolve();

				const out = await engine.waitForRun<{ first: EngineJsonValue; second: EngineJsonValue }>("sig-1");
				assert.deepEqual(out, {
					status: "completed",
					value: {
						first: { kind: "signal", signal: "approve", key: "k1", value: { ok: true } },
						second: { kind: "timeout" },
					},
				});
			});
		});

		runner.it(
			"runs nonCancellable cleanup on cancel and honors child parentClosePolicy cancel vs abandon",
			async () => {
				await withEngine(async (engine) => {
					let cleanedUp = false;
					let ownedCancelled = false;
					let detachedCompleted = false;
					const started = Promise.withResolvers<void>();
					const ownedStarted = Promise.withResolvers<void>();
					const finishDetached = Promise.withResolvers<void>();

					const childWf: WorkflowDefinition<{ mode: "owned" | "detached" }, string> = {
						name: "child.wf",
						async run(wfCtx, input) {
							try {
								if (input.mode === "detached") {
									await wfCtx.step("detached-wait", "waitDetached", null);
									detachedCompleted = true;
									return "detached-ok";
								}
								ownedStarted.resolve();
								await wfCtx.waitForSignal("forever", [{ signal: "never", key: "x" }]);
								return "never";
							} catch (error) {
								if (wfCtx.signal.aborted && input.mode === "owned") ownedCancelled = true;
								throw error;
							}
						},
					};

					const parentWf: WorkflowDefinition<Record<string, never>, string> = {
						name: "parent.wf",
						async run(wfCtx) {
							await wfCtx.startChild("c-owned", {
								runId: "child-owned",
								workflow: "child.wf",
								input: { mode: "owned" },
								parentClosePolicy: "cancel",
							});
							await wfCtx.startChild("c-detached", {
								runId: "child-detached",
								workflow: "child.wf",
								input: { mode: "detached" },
								parentClosePolicy: "abandon",
							});
							await wfCtx.step("mark-ready", "markReady", null);
							try {
								await wfCtx.waitForSignal("block", [{ signal: "never", key: "y" }]);
								return "done";
							} catch (error) {
								assert.equal(wfCtx.signal.aborted, true, "parent interrupted without a cancellation signal");
								await withCleanup(wfCtx, async (scope) => {
									await scope.step("cleanup", "cleanup", null);
								});
								throw error;
							}
						},
					};

					engine.register({
						workflows: [parentWf, childWf],
						activities: {
							markReady: async () => {
								started.resolve();
								return null;
							},
							cleanup: async () => {
								cleanedUp = true;
								return null;
							},
							waitDetached: async () => {
								await finishDetached.promise;
								return null;
							},
						},
					});

					await engine.startRun({ runId: "parent-1", workflow: "parent.wf", input: {} });
					await Promise.all([started.promise, ownedStarted.promise]);

					assert.equal(await engine.cancelRun("parent-1", "user cancelled"), "cancelled");
					const parentOutcome = await engine.waitForRun("parent-1");
					assert.equal(parentOutcome.status, "cancelled");
					assert.equal(cleanedUp, true);
					assert.equal(ownedCancelled, true);

					finishDetached.resolve();
					const detachedOutcome = await engine.waitForRun("child-detached");
					assert.deepEqual(detachedOutcome, { status: "completed", value: "detached-ok" });
					assert.equal(detachedCompleted, true);
				});
			},
		);

		runner.it("serializes unrelated roots and siblings while allowing keyed descendants at any depth", async () => {
			await withEngine(async (engine) => {
				const order: string[] = [];
				const rootStarted = Promise.withResolvers<void>();
				const activities = {
					started: async (_input: null) => {
						rootStarted.resolve();
						return null;
					},
					record: async (id: string) => {
						order.push(id);
						return id;
					},
				};
				const tree: WorkflowDefinition<{ depth: number; id: string }, string, typeof activities> = {
					name: "keyed.tree",
					async run(ctx, input) {
						if (ctx.runId === "tree") await ctx.step("started", "started", null);
						if (input.depth === 0) return ctx.step("leaf", "record", input.id);
						const children = [];
						for (const suffix of ["a", "b"]) {
							children.push(
								await ctx.startChild(`child:${suffix}`, {
									runId: `${ctx.runId}:${suffix}`,
									workflow: "keyed.tree",
									concurrencyKey: "tree",
									input: { depth: input.depth - 1, id: `${input.id}:${suffix}` },
								}),
							);
						}
						await Promise.all(children.map((child) => child.result()));
						return input.id;
					},
				};
				engine.register({
					workflows: [tree],
					activities,
				});
				await engine.startRun({
					runId: "tree",
					workflow: tree.name,
					concurrencyKey: "tree",
					input: { depth: 2, id: "tree" },
				});
				await rootStarted.promise;
				await engine.startRun({
					runId: "outside",
					workflow: tree.name,
					concurrencyKey: "tree",
					input: { depth: 0, id: "outside" },
				});
				assert.equal(
					(await engine.waitForRun("tree", AbortSignal.timeout(runCompletionTimeoutMs))).status,
					"completed",
				);
				await engine.waitForRun("outside", AbortSignal.timeout(runCompletionTimeoutMs));
				assert.deepEqual(order, ["tree:a:a", "tree:a:b", "tree:b:a", "tree:b:b", "outside"]);
			});
		});

		runner.it("keeps a wait-any winner stable after every child settles and the parent sleeps", async () => {
			await withEngine(async (engine) => {
				const observed: string[] = [];
				engine.register({
					workflows: [
						{
							name: "selection.child",
							async run(ctx, input: { wait: boolean }) {
								if (input.wait) await ctx.waitForSignal("release", [{ signal: "release", key: "selection" }]);
								return ctx.runId;
							},
						},
						{
							name: "selection.parent",
							async run(ctx) {
								await ctx.startChild("slow", {
									runId: "slow",
									workflow: "selection.child",
									input: { wait: true },
								});
								await ctx.startChild("fast", {
									runId: "fast",
									workflow: "selection.child",
									input: { wait: false },
								});
								const selected = await waitForAnyChild(ctx, "choice", ["slow", "fast"]);
								const recorded = await ctx.step("record", "record", selected.runId);
								await ctx.waitForChild("slow-settled", "slow");
								const now = await ctx.now("hold");
								await ctx.sleepUntil("hold", now + 80);
								return { selected: selected.runId, recorded };
							},
						},
					],
					activities: {
						record: async (runId: string) => {
							observed.push(runId);
							await engine.sendSignal({ runId: "slow", signal: "release", key: "selection", payload: null });
							return runId;
						},
					},
				});
				await engine.startRun({ runId: "selection", workflow: "selection.parent", input: null });
				assert.deepEqual(await engine.waitForRun("selection", AbortSignal.timeout(runCompletionTimeoutMs)), {
					status: "completed",
					value: { selected: "fast", recorded: "fast" },
				});
				assert.deepEqual(observed, ["fast"]);
			});
		});

		runner.it("expires missing activity heartbeats and resets the deadline on every heartbeat", async () => {
			await withEngine(async (engine) => {
				const attempts: number[] = [];
				let firstAborted = false;
				engine.register({
					workflows: [
						{
							name: "heartbeat.deadline",
							async run(ctx) {
								return ctx.step("work", "work", null, {
									heartbeatTimeoutMs: 30,
									retry: { maxAttempts: 2, initialDelayMs: 1 },
								});
							},
						},
					],
					activities: {
						work: async (_input, ctx) => {
							attempts.push(ctx.attempt);
							if (ctx.attempt === 1) {
								ctx.signal.addEventListener(
									"abort",
									() => {
										firstAborted = true;
									},
									{ once: true },
								);
								await new Promise((resolve) => setTimeout(resolve, 100));
								return "missed";
							}
							const timer = setInterval(() => ctx.heartbeat?.({ alive: true }), 5);
							try {
								await new Promise((resolve) => setTimeout(resolve, 80));
								return "alive";
							} finally {
								clearInterval(timer);
							}
						},
					},
				});
				await engine.startRun({ runId: "heartbeat", workflow: "heartbeat.deadline", input: null });
				assert.deepEqual(await engine.waitForRun("heartbeat", AbortSignal.timeout(runCompletionTimeoutMs)), {
					status: "completed",
					value: "alive",
				});
				assert.deepEqual(attempts, [1, 2]);
				assert.equal(firstAborted, true);
			});
		});

		runner.it("aborts a parked follow-up chained from nonCancellable settlement", async () => {
			await withEngine(async (engine) => {
				const firstStarted = Promise.withResolvers<void>();
				const firstRelease = Promise.withResolvers<void>();
				const parked = Promise.withResolvers<string>();
				let cancelled = false;
				const firstTool = defineTool({
					name: "first_gate",
					description: "First gate",
					parameters: Type.Object({}),
					replay: "safe",
					async execute() {
						firstStarted.resolve();
						await firstRelease.promise;
						return { output: [{ type: "text", text: "ok" }] };
					},
				});
				const parkTool = defineTool({
					name: "next_park",
					description: "Follow-up gate",
					parameters: Type.Object({}),
					replay: "safe",
					async execute(_params, api) {
						if (!api.wake) return { kind: "sleep", signals: [{ signal: "go", key: "k" }] };
						return { output: [{ type: "text", text: "released" }] };
					},
					async cancel() {
						cancelled = true;
					},
				});
				const scripted = fauxProvider();
				scripted.setResponses([
					fauxAssistantMessage([fauxToolCall("first_gate", {}, { id: "first" })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxToolCall("next_park", {}, { id: "second" })], { stopReason: "toolUse" }),
				]);
				const models = createModels();
				models.setProvider(scripted.provider);
				const model = scripted.getModel();
				const runtime = createRuntime({
					models,
					engine,
					ownsEngine: false,
					extensions: [defineExtension({ name: "chain", tools: [firstTool, parkTool] })],
				});
				runtime.subscribe((event) => {
					if (event.type === "tool_parked") parked.resolve(event.runId);
				});
				try {
					const conv = await runtime.createConversation({
						agent: {
							model: { provider: model.provider, modelId: model.id },
							maxTurns: 1,
							afterFailedRun: "drain",
						},
					});
					const first = await conv.submit({ type: "input", content: "Start" });
					await firstStarted.promise;
					await conv.followUp("Follow-up");
					firstRelease.resolve();
					assert.equal((await first.wait()).status, "unanswered");
					const parkedRun = await parked.promise;
					const abort = conv.abort("stop follow-up");
					let abortTimer: ReturnType<typeof setTimeout> | undefined;
					try {
						await Promise.race([
							abort,
							new Promise((_, reject) => {
								abortTimer = setTimeout(() => reject(new Error("Chained abort did not finish")), 2_000);
							}),
						]);
						assert.equal(cancelled, true);
					} finally {
						clearTimeout(abortTimer);
						// Release the recovery wait without blocking forever on an unresponsive cancellation.
						await engine.sendSignal({ runId: parkedRun, signal: "go", key: "k", payload: null });
					}
				} finally {
					firstRelease.resolve();
					await runtime.close();
				}
			});
		});
	});
}
