import { expectCapability, expectPresent } from "./expect-present.ts";
import type { ActivityContext, DurableEngine, WorkflowDefinition } from "@tome/agent/engine";
import { type StepCommitTransaction, useApplicationTransactionScope } from "@tome/core/engine";
import { expect, it } from "vitest";

type WithEngine = (work: (engine: DurableEngine) => Promise<void>) => Promise<void>;

export function activityChildCases(withEngine: WithEngine, bounded = false) {
	it.each([true, false])(
		"releases a step whose unawaited commit ignores the abort signal (observed %s)",
		async (observed) =>
			withEngine(async (engine) => {
				const blocked = Promise.withResolvers<void>();
				const started = Promise.withResolvers<StepCommitTransaction>();
				let rollbacks = 0;
				const settled: string[] = [];
				try {
					engine.register({
						workflows: [{ name: "job", run: (wf) => wf.step("outer", "finish", null, { timeoutMs: 9000 }) }],
						activities: {
							async finish(_, ctx) {
								if (!ctx.commit) throw new Error("Step commit unavailable");
								const save = ctx.commit(async (tx) => {
									useApplicationTransactionScope(tx.scope).onRollback(() => {
										rollbacks++;
									});
									started.resolve(tx);
									await blocked.promise;
									return "late";
								});
								if (observed)
									void save.then(
										(value) => settled.push(value),
										() => settled.push("rolled back"),
									);
								await started.promise;
								return "finished";
							},
						},
					});
					await engine.startRun({ runId: "job", workflow: "job", input: null });
					const tx = await started.promise;
					expect(await engine.waitForRun("job", AbortSignal.timeout(2000))).toEqual({
						status: "completed",
						value: "finished",
					});
					expect(settled).toEqual(observed ? ["rolled back"] : []);
					expect(rollbacks).toBe(1);
					expect(() => useApplicationTransactionScope(tx.scope)).toThrow("no longer active");
					if (tx.kind === "sqlite")
						await expect(async () => tx.sql.exec("SELECT 1")).rejects.toThrow("no longer active");
				} finally {
					blocked.resolve();
				}
			}),
	);

	it("rejects an activity claiming an existing unrelated run and leaves it running", async () =>
		withEngine(async (engine) => {
			const target = { workflow: "separate", runId: "main", input: null };
			engine.register({
				workflows: [
					{
						name: "separate",
						supervision: "manual",
						run: (wf) => wf.waitForSignal("end", [{ signal: "finish", key: "main" }]),
					},
					{ name: "claim", supervision: "manual", run: (wf) => wf.step("take", "take", null) },
				],
				activities: {
					async take(_, ctx) {
						if (!ctx.startChild) throw new Error("Activity child bridge unavailable");
						const foreign = await ctx.startChild("unrelated", target);
						await foreign.cancel("owned by this activity");
						return foreign.runId;
					},
				},
			});
			await engine.startRun(target);
			await engine.startRun({ runId: "other", workflow: "claim", input: null });
			expect(await engine.waitForRun("other", AbortSignal.timeout(5000))).toMatchObject({
				status: "failed",
				error: { message: expect.stringContaining("different ownership") },
			});
			expect(await engine.getRun(target.runId)).toEqual({ status: "running" });
			await engine.sendSignal({ runId: "main", signal: "finish", key: "main", payload: null });
			expect((await engine.waitForRun("main")).status).toBe("completed");
		}));
	it.each(["first attempt", "retry"])(
		"preserves the handed-off child and cancels unclaimed work before commit on %s",
		async (mode) =>
			withEngine(async (engine) => {
				const afterCommit: string[] = [];
				engine.register({
					workflows: [
						{
							name: "parent",
							async run(wf) {
								const id = await wf.step("start", "delegate", null, {
									retry: { maxAttempts: mode === "retry" ? 2 : 1, initialDelayMs: 2 },
								});
								if (typeof id !== "string") throw new Error("Missing child ID");
								return wf.waitForChild("join", id);
							},
						},
						{ name: "child", run: (wf) => wf.waitForSignal("wake", [{ signal: "done", key: "key" }]) },
					],
					activities: {
						async delegate(_, ctx) {
							if (!ctx.startChild || !ctx.commit) throw new Error("Missing transactional activities");
							if (ctx.attempt === 1) {
								await ctx.startChild("discard", { workflow: "child", runId: "discard", input: null });
								const child = await ctx.startChild("keep", { workflow: "child", runId: "keep", input: null });
								child.handoff?.();
								if (mode === "retry") throw new Error("Stopped after saving the handoff");
							} else ctx.restoreChildHandoffs?.(["keep"]);
							await ctx.commit(async () => "keep");
							afterCommit.push((await engine.getRun("discard"))?.status ?? "missing");
							await ctx.startChild("late", { workflow: "child", runId: "late", input: null }).then(
								() => afterCommit.push("admitted"),
								(error: unknown) => afterCommit.push(error instanceof Error ? error.message : "unknown"),
							);
							return "discard";
						},
					},
				});
				await engine.startRun({ runId: "root", workflow: "parent", input: null });
				await expect
					.poll(() => engine.getRun("discard"), { timeout: 4500 })
					.toMatchObject({
						status: "cancelled",
						reason: "Activity completed without awaiting child",
					});
				expect(await engine.getRun("keep")).toEqual({ status: "running" });
				await engine.sendSignal({ runId: "keep", signal: "done", key: "key", payload: 12 });
				expect(await engine.waitForRun("root")).toMatchObject({
					status: "completed",
					value: { status: "completed", value: { value: 12 } },
				});
				expect(afterCommit).toEqual(["cancelled", "Activity already completed"]);
				expect(await engine.getRun("late")).toBeUndefined();
			}),
	);
	it.each(["late admission", "dangling", "unobserved", "retry", "retry with another key", "handoff"])(
		"settles a supervised parent with a %s child",
		async (mode) => {
			await withEngine(async (worker) => {
				const parent = { runId: "p", workflow: "main", input: null };
				const child = { workflow: "child" };
				worker.register({
					workflows: [
						{
							name: child.workflow,
							async run(wf, input) {
								if (input === 1) await wf.waitForSignal("wait", [{ signal: "hold", key: "hold" }]);
								return input;
							},
						},
						{
							name: parent.workflow,
							supervision: "drain",
							async run(wf) {
								const sent = await wf.step("issue", "issue", null, {
									retry: { maxAttempts: 2, initialDelayMs: 5 },
								});
								if (mode === "handoff") return (await wf.waitForChild("receive", "job-1")).status;
								return sent;
							},
						},
					],
					activities: {
						async issue(_input: unknown, ctx: ActivityContext) {
							if (!ctx.startChild) throw new Error("no child support");
							const key = mode === "retry with another key" && ctx.attempt === 2 ? "replacement" : "job";
							const admission = ctx.startChild(key, {
								...child,
								runId: `job-${ctx.attempt}`,
								input: mode === "handoff" ? 2 : ctx.attempt,
							});
							if (mode === "late admission") return "done";
							const handle = await admission;
							if (mode === "handoff") handle.handoff?.();
							if (mode === "dangling") void handle.result().catch(() => undefined);
							if (mode.startsWith("retry")) {
								if (ctx.attempt === 1) {
									if (mode === "retry") await handle.cancel("replaced");
									throw new Error("retry");
								}
								const result = await handle.result();
								return result.status === "completed" ? result.value : null;
							}
							return "done";
						},
					},
				});
				await worker.startRun(parent);
				expect(await worker.waitForRun(parent.runId, AbortSignal.timeout(4500))).toEqual({
					status: "completed",
					value: mode === "handoff" ? "completed" : mode.startsWith("retry") ? 2 : "done",
				});
				expect((await worker.getRun("job-1"))?.status).toBe(mode === "handoff" ? "completed" : "cancelled");
			});
		},
	);

	it("joins the admitted child across a retry and discards unclaimed work even if the retry skips it", async () =>
		withEngine(async (engine) => {
			let calls = 0;
			engine.register({
				workflows: [
					{
						name: "parent",
						run: (wf) => wf.step("read", "read", null, { retry: { maxAttempts: 2, initialDelayMs: 2 } }),
					},
					{ name: "runner", run: (wf) => wf.step("tally", "tally", null) },
					{ name: "omitted", run: (wf) => wf.waitForSignal("sleep", [{ signal: "release", key: "unused" }]) },
				],
				activities: {
					async read(_, ctx) {
						if (!ctx.startChild) throw new Error("Activity child bridge unavailable");
						const handle = await ctx.startChild("stable", { runId: "keeper", workflow: "runner", input: null });
						if (ctx.attempt === 1) {
							await ctx.startChild("skipped", { runId: "unused", workflow: "omitted", input: null });
							throw new Error("Retry while the child is still owned");
						}
						const value = await handle.result();
						return value.status === "completed" ? value.value : null;
					},
					async tally() {
						return ++calls;
					},
				},
			});
			await engine.startRun({ runId: "main", workflow: "parent", input: null });
			expect(await engine.waitForRun("main", AbortSignal.timeout(4500))).toEqual({ status: "completed", value: 1 });
			expect(calls).toBe(1);
			expect((await engine.getRun("unused"))?.status).toBe("cancelled");
		}));
	it("keeps the parent activity alive while its owned grandchild sleeps and waits for a signal", async () =>
		withEngine(async (engine) => {
			const activityCalls: string[] = [];
			const leafStarted = Promise.withResolvers<void>();
			const activities = {
				outer: async (input: { depth: number }, activity: ActivityContext) => {
					activityCalls.push(activity.runId);
					if (!activity.startChild) throw new Error("Activity child bridge unavailable");
					const child = await activity.startChild<{ depth: number }, string>("child", {
						runId: `${activity.runId}:child`,
						workflow: "activity.chain",
						concurrencyKey: "chain-key",
						input: { depth: input.depth - 1 },
					});
					const outcome = await child.result();
					if (outcome.status !== "completed") throw new Error(`Child ${outcome.status}`);
					return outcome.value;
				},
				started: async (_input: null) => {
					leafStarted.resolve();
					return null;
				},
			};
			const chain: WorkflowDefinition<{ depth: number }, string, typeof activities> = {
				name: "activity.chain",
				async run(ctx, input) {
					if (input.depth > 0) return ctx.step("outer", "outer", input);
					await ctx.step("started", "started", null);
					await ctx.sleepUntil("nap", (await ctx.now("now")) + 20);
					await ctx.waitForSignal("gate", [{ signal: "go", key: "key" }]);
					return "finished";
				},
			};
			engine.register({
				workflows: [chain],
				activities,
			});
			await engine.startRun({
				runId: "root",
				workflow: chain.name,
				concurrencyKey: "chain-key",
				input: { depth: 2 },
			});
			await leafStarted.promise;
			expect(await engine.getRun("root")).toEqual({ status: "running" });
			await engine.sendSignal({ runId: "root:child:child", signal: "go", key: "key", payload: null });
			expect(await engine.waitForRun("root")).toEqual({ status: "completed", value: "finished" });
			expect(activityCalls).toEqual(["root", "root:child"]);
		}));

	it("cancels the owned child before allowing its parent activity to finish abort cleanup", async () =>
		withEngine(async (engine) => {
			const entered = Promise.withResolvers<void>();
			const events: string[] = [];
			engine.register({
				workflows: [
					{ name: "activity.parent", run: (ctx) => ctx.step("outer", "outer", null) },
					{
						name: "activity.child",
						async run(ctx) {
							try {
								await ctx.step("entered", "entered", null);
								return await ctx.waitForSignal("gate", [{ signal: "go", key: "key" }]);
							} catch (error) {
								if (ctx.signal.aborted) await ctx.nonCancellable(() => ctx.step("cleanup", "cleanup", null));
								throw error;
							}
						},
					},
				],
				activities: {
					outer: async (_: null, activity: ActivityContext) => {
						if (!activity.startChild) throw new Error("Activity child bridge unavailable");
						const child = await activity.startChild("child", {
							runId: "abort-child",
							workflow: "activity.child",
							input: null,
						});
						try {
							return await child.result();
						} finally {
							events.push("parent-cleanup");
						}
					},
					entered: async () => {
						entered.resolve();
						return null;
					},
					cleanup: async () => {
						await new Promise((resolve) => setTimeout(resolve, 10));
						events.push("child-cleanup");
						return null;
					},
				},
			});
			await engine.startRun({ runId: "abort-parent", workflow: "activity.parent", input: null });
			await entered.promise;
			await engine.cancelRun("abort-parent", "stop");
			expect((await engine.waitForRun("abort-child")).status).toBe("cancelled");
			expect((await engine.waitForRun("abort-parent")).status).toBe("cancelled");
			await expect.poll(() => events).toEqual(["child-cleanup", "parent-cleanup"]);
		}));

	it("cancels an awaited child when the activity times out without cancelling the parent signal", async () =>
		withEngine(async (engine) => {
			const entered = Promise.withResolvers<void>();
			engine.register({
				workflows: [
					{ name: "timeout.parent", run: (ctx) => ctx.step("outer", "outer", null, { timeoutMs: 400 }) },
					{
						name: "timeout.child",
						async run(ctx) {
							await ctx.step("entered", "entered", null);
							return await ctx.waitForSignal("gate", [{ signal: "go", key: "key" }]);
						},
					},
				],
				activities: {
					outer: async (_: null, activity: ActivityContext) => {
						if (!activity.startChild) throw new Error("Activity child bridge unavailable");
						const child = await activity.startChild("child", {
							runId: "timeout-child",
							workflow: "timeout.child",
							input: null,
						});
						return await child.result();
					},
					entered: async () => {
						entered.resolve();
						return null;
					},
				},
			});
			await engine.startRun({ runId: "timeout-parent", workflow: "timeout.parent", input: null });
			await entered.promise;
			expect(await engine.waitForRun("timeout-parent")).toMatchObject({
				status: "failed",
				error: { message: "Step outer timed out after 400ms" },
			});
			expect((await engine.waitForRun("timeout-child")).status).toBe("cancelled");
		}));
	if (!bounded) return;
	it("lets an awaited child drain unfinished owned work with one worker slot", async () =>
		withEngine(async (engine) => {
			const records = expectCapability(engine, "getRunRecord");
			const release = Promise.withResolvers<void>();
			engine.register({
				workflows: [
					{ name: "outer", run: (wf) => wf.step("delegate", "delegate", null) },
					{
						name: "middle",
						supervision: "drain",
						async run(wf) {
							await wf.startChild("detached", {
								runId: "detached",
								workflow: "leaf",
								input: null,
								parentClosePolicy: "abandon",
							});
							await wf.startChild("owned", { runId: "owned", workflow: "leaf", input: null });
							return "middle result";
						},
					},
					{ name: "leaf", run: (wf) => wf.step("work", "work", null) },
				],
				activities: {
					async delegate(_, ctx) {
						const child = await expectCapability(ctx, "startChild").startChild("job", {
							runId: "middle",
							workflow: "middle",
							input: null,
						});
						return child.result();
					},
					async work(_, ctx) {
						await release.promise;
						return ctx.runId;
					},
				},
			});
			try {
				await engine.startRun({ runId: "outer", workflow: "outer", input: null });
				await expect.poll(async () => (await records.getRunRecord("middle"))?.status).toBe("completing");
				expect(await engine.sendSignal({ runId: "middle", signal: "late", key: "k", payload: 1 })).toBe("closed");
				await expect.poll(async () => (await records.getRunRecord("owned"))?.status).toBe("running");
				expect((await records.getRunRecord("detached"))?.status).toBe("queued");
			} finally {
				release.resolve();
			}
			expect(await engine.waitForRun("outer", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: { status: "completed", value: "middle result" },
			});
			expect(await engine.getRun("owned")).toEqual({ status: "completed", value: "owned" });
			expect(await engine.waitForRun("detached", AbortSignal.timeout(5000))).toEqual({
				status: "completed",
				value: "detached",
			});
		}));

	it.each(["workflow", "activity"])(
		"lets the %s cancel and join a suspended child with one worker slot",
		async (caller) =>
			withEngine(async (engine) => {
				const records = expectCapability(engine, "getRunRecord");
				let cleanups = 0;
				engine.register({
					workflows: [
						{
							name: "parent",
							async run(wf) {
								const child = await wf.startChild("child", { runId: "child", workflow: "child", input: null });
								await wf.waitForSignal("stop", [{ signal: "stop", key: "stop" }]);
								if (caller === "workflow") await child.cancel("requested");
								else await wf.step("cancel", "cancel", child.runId);
								return child.result();
							},
						},
						{
							name: "child",
							async run(wf) {
								try {
									return await wf.waitForSignal("wait", [{ signal: "hold", key: "hold" }]);
								} finally {
									await wf.nonCancellable(() => wf.step("cleanup", "cleanup", null));
								}
							},
						},
					],
					activities: {
						cleanup: async () => ++cleanups,
						cancel: async (id: string) => engine.cancelRun(id, "requested"),
					},
				});
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				await expect.poll(async () => (await records.getRunRecord("child"))?.status).toBe("suspended");
				await engine.sendSignal({ runId: "parent", signal: "stop", key: "stop", payload: null });
				expect(await engine.waitForRun("parent", AbortSignal.timeout(5000))).toEqual({
					status: "completed",
					value: { status: "cancelled", reason: "requested" },
				});
				expect(cleanups).toBe(1);
			}),
	);

	it("lends one slot to an owned awaited sibling at a time and never lends it to unrelated work", async () =>
		withEngine(async (engine) => {
			const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
			const entered: number[] = [];
			let unrelatedStarted = false;
			try {
				engine.register({
					workflows: [
						{ name: "bounded.parent", run: (ctx) => ctx.step("outer", "outer", null) },
						{ name: "bounded.child", run: (ctx, input) => ctx.step("work", "work", input) },
						{ name: "bounded.unrelated", run: (ctx) => ctx.step("unrelated", "unrelated", null) },
					],
					activities: {
						outer: async (_: null, activity: ActivityContext) => {
							if (!activity.startChild) throw new Error("Activity child bridge unavailable");
							const children = [];
							for (const index of [0, 1]) {
								children.push(
									await activity.startChild(`${index}`, {
										runId: `bounded-child-${index}`,
										workflow: "bounded.child",
										input: index,
									}),
								);
							}
							await Promise.all(children.map((child) => child.result()));
							return "done";
						},
						work: async (index: number) => {
							entered.push(index);
							await expectPresent(gates[index]).promise;
							return index;
						},
						unrelated: async () => {
							unrelatedStarted = true;
							return null;
						},
					},
				});
				await engine.startRun({ runId: "bounded-parent", workflow: "bounded.parent", input: null });
				await expect.poll(() => entered.length).toBe(1);
				await engine.startRun({ runId: "unrelated", workflow: "bounded.unrelated", input: null });
				await new Promise((resolve) => setTimeout(resolve, 30));
				expect(entered).toEqual([0]);
				expect(unrelatedStarted).toBe(false);
				expectPresent(gates[0]).resolve();
				await expect.poll(() => entered.length).toBe(2);
				expect(unrelatedStarted).toBe(false);
				expectPresent(gates[1]).resolve();
				expect(await engine.waitForRun("bounded-parent")).toEqual({ status: "completed", value: "done" });
				expect((await engine.waitForRun("unrelated")).status).toBe("completed");
			} finally {
				for (const gate of gates) gate.resolve();
			}
		}));
}

export async function checkInterruptedActivity(open: () => Promise<DurableEngine>) {
	const admitted = Promise.withResolvers<void>();
	const hold = Promise.withResolvers<void>();
	let resumed = false;
	const workflows: WorkflowDefinition[] = [
		{ name: "main", run: (wf) => wf.step('work,"1"', "work", null) },
		{ name: "park", run: (wf) => wf.waitForSignal("pause", [{ signal: "end", key: "child" }]) },
	];
	const activities = {
		async work(_: null, ctx: ActivityContext) {
			if (!resumed) {
				if (!ctx.startChild) throw new Error("Activity child bridge unavailable");
				await ctx.startChild("orphan", { workflow: "park", runId: "pending", input: null });
				admitted.resolve();
				await hold.promise;
			}
			return "done";
		},
	};
	let worker = await open();
	try {
		worker.register({ workflows, activities });
		await worker.startRun({ workflow: "main", runId: "original", input: null });
		await admitted.promise;
		await worker.close();
		resumed = true;
		worker = await open();
		worker.register({ workflows, activities });
		await expect.poll(async () => (await worker.getRun("pending"))?.status, { timeout: 3000 }).toBe("cancelled");
		expect(await worker.waitForRun("original", AbortSignal.timeout(3000))).toEqual({
			status: "completed",
			value: "done",
		});
	} finally {
		hold.resolve();
		await worker.close();
	}
}
