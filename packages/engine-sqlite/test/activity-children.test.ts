import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ActivityContext,
	type DurableEngine,
	InProcessEngine,
	ReplayTestEngine,
	type WorkflowDefinition,
} from "@tome/agent/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

const engines: readonly { readonly name: string; open(): Promise<DurableEngine> }[] = [
	{ name: "InProcessEngine", open: async () => new InProcessEngine() },
	{ name: "ReplayTestEngine", open: async () => new ReplayTestEngine() },
	{
		name: "SqliteDurableEngine concurrency=1",
		open: () => openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 }),
	},
];

for (const fixture of engines) {
	describe(`${fixture.name} activity children`, () => {
		it("keeps the parent activity alive while its owned grandchild sleeps and waits for a signal", async () => {
			const engine = await fixture.open();
			const activityCalls: string[] = [];
			const leafStarted = Promise.withResolvers<void>();
			try {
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
			} finally {
				await engine.close();
			}
		});

		it("cancels the owned child before allowing its parent activity to finish abort cleanup", async () => {
			const engine = await fixture.open();
			const entered = Promise.withResolvers<void>();
			const events: string[] = [];
			try {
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
			} finally {
				await engine.close();
			}
		});

		it("cancels an awaited child when the activity times out without cancelling the parent signal", async () => {
			const engine = await fixture.open();
			const entered = Promise.withResolvers<void>();
			try {
				engine.register({
					workflows: [
						{ name: "timeout.parent", run: (ctx) => ctx.step("outer", "outer", null, { timeoutMs: 80 }) },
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
					error: { message: "Step outer timed out after 80ms" },
				});
				expect((await engine.waitForRun("timeout-child")).status).toBe("cancelled");
			} finally {
				await engine.close();
			}
		});
	});
}

describe("SqliteDurableEngine bounded activity child scheduling", () => {
	it("lends one slot to an owned awaited sibling at a time and never lends it to unrelated work", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 });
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
			await engine.close();
		}
	});

	for (const { replay, concurrency } of [
		{ replay: "safe", concurrency: 1 },
		{ replay: "unsafe", concurrency: 1 },
		{ replay: "unsafe", concurrency: 2 },
	]) {
		it(`gates child execution and recovers a ${replay} parent across two SQLite workers with concurrency=${concurrency}`, async () => {
			const directory = mkdtempSync(join(tmpdir(), "tome-activity-child-"));
			const path = join(directory, "engine.sqlite");
			let parentCalls = 0;
			let childCalls = 0;
			let childResumes = 0;
			let childCleanups = 0;
			const attach = Promise.withResolvers<void>();
			const childCreated = Promise.withResolvers<void>();
			const cancelUnsafe = Promise.withResolvers<void>();
			const workflows: readonly WorkflowDefinition[] = [
				{ name: "reopen.parent", run: (ctx) => ctx.step("outer", "outer", null) },
				{
					name: "reopen.child",
					async run(ctx) {
						try {
							await ctx.step("started", "started", null);
							const wake = await ctx.waitForSignal("gate", [{ signal: "go", key: "key" }]);
							await ctx.step("after", "after", null);
							return wake;
						} catch (error) {
							if (ctx.signal.aborted) await ctx.nonCancellable(() => ctx.step("cleanup", "cleanup", null));
							throw error;
						}
					},
				},
			];
			const activities = {
				outer: async (_: null, activity: ActivityContext) => {
					parentCalls++;
					if (parentCalls > 1 && replay === "unsafe") {
						await cancelUnsafe.promise;
						await second.cancelRun("reopen-child", "Unsafe owner interrupted");
						return "interrupted";
					}
					if (!activity.startChild) throw new Error("Activity child bridge unavailable");
					const child = await activity.startChild("stable", {
						runId: "reopen-child",
						workflow: "reopen.child",
						input: null,
					});
					childCreated.resolve();
					await attach.promise;
					return await child.result();
				},
				started: async () => {
					childCalls++;
					return null;
				},
				after: async () => {
					childResumes++;
					return null;
				},
				cleanup: async () => {
					childCleanups++;
					return null;
				},
			};
			const engine = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 10, workerId: "first" });
			const second = await openNodeSqliteEngine(path, {
				concurrency,
				pollIntervalMs: 10,
				workerId: "second",
			});
			try {
				engine.register({ workflows, activities });
				await engine.startRun({ runId: "reopen-parent", workflow: "reopen.parent", input: null });
				await childCreated.promise;
				second.register({ workflows, activities });
				await new Promise((resolve) => setTimeout(resolve, 35));
				expect(childCalls).toBe(0);
				expect((await second.getRunRecord("reopen-child"))?.status).toBe("queued");
				attach.resolve();
				await expect.poll(async () => (await engine.getRunRecord("reopen-child"))?.status).toBe("suspended");
				expect((await engine.getRunRecord("reopen-child"))?.parentRunId).toBe("reopen-parent");
				await engine.close();
				await expect.poll(() => parentCalls).toBe(2);
				await second.sendSignal({ runId: "reopen-child", signal: "go", key: "key", payload: "ok" });
				if (replay === "unsafe") {
					await new Promise((resolve) => setTimeout(resolve, 35));
					expect(childResumes).toBe(0);
					cancelUnsafe.resolve();
					expect(await second.waitForRun("reopen-parent")).toEqual({ status: "completed", value: "interrupted" });
					expect((await second.getRunRecord("reopen-child"))?.status).toBe("cancelled");
					expect(childCleanups).toBe(1);
				} else
					expect(await second.waitForRun("reopen-parent")).toEqual({
						status: "completed",
						value: { status: "completed", value: { kind: "signal", signal: "go", key: "key", value: "ok" } },
					});
				expect(parentCalls).toBe(2);
				expect(childCalls).toBe(1);
			} finally {
				attach.resolve();
				cancelUnsafe.resolve();
				await engine.close();
				await second.close();
				rmSync(directory, { recursive: true, force: true });
			}
		});
	}

	it("allows ordinary workflow children to resume on a second worker while their parent is durably suspended", async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-workflow-child-"));
		const path = join(directory, "engine.sqlite");
		const first = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 10 });
		const second = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 10 });
		const workflows: readonly WorkflowDefinition[] = [
			{
				name: "ordinary.parent",
				async run(ctx) {
					const child = await ctx.startChild("child", {
						runId: "ordinary-child",
						workflow: "ordinary.child",
						input: null,
					});
					return await child.result();
				},
			},
			{
				name: "ordinary.child",
				async run(ctx) {
					return await ctx.waitForSignal("gate", [{ signal: "go", key: "key" }]);
				},
			},
		];
		try {
			first.register({ workflows, activities: {} });
			await first.startRun({ runId: "ordinary-parent", workflow: "ordinary.parent", input: null });
			await expect.poll(async () => (await first.getRunRecord("ordinary-child"))?.status).toBe("suspended");
			await first.close();
			second.register({ workflows, activities: {} });
			await second.sendSignal({ runId: "ordinary-child", signal: "go", key: "key", payload: "ok" });
			expect((await second.waitForRun("ordinary-parent")).status).toBe("completed");
		} finally {
			await first.close();
			await second.close();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it("retains a completed child while its parent activity is interrupted and resumed", async () => {
		const directory = mkdtempSync(join(tmpdir(), "tome-activity-child-outcome-"));
		const path = join(directory, "engine.sqlite");
		const completed = Promise.withResolvers<void>();
		const hold = Promise.withResolvers<void>();
		let parentCalls = 0;
		const workflows: readonly WorkflowDefinition[] = [
			{ name: "purge.parent", run: (ctx) => ctx.step("outer", "outer", null) },
			{ name: "purge.child", run: async () => "child-result" },
		];
		const activities = {
			outer: async (_: null, activity: ActivityContext) => {
				parentCalls++;
				if (!activity.startChild) throw new Error("Activity child bridge unavailable");
				const child = await activity.startChild("child", {
					runId: "purge-child",
					workflow: "purge.child",
					input: null,
				});
				const outcome = await child.result();
				completed.resolve();
				if (parentCalls === 1) await hold.promise;
				return outcome;
			},
		};
		let engine = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 10 });
		try {
			engine.register({ workflows, activities });
			await engine.startRun({ runId: "purge-parent", workflow: "purge.parent", input: null });
			await completed.promise;
			expect(await engine.purgeSettledRuns({ statuses: ["completed"] })).toBe(0);
			await engine.close();
			engine = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 10 });
			engine.register({ workflows, activities });
			expect(await engine.waitForRun("purge-parent")).toEqual({
				status: "completed",
				value: { status: "completed", value: "child-result" },
			});
			expect(await engine.getRun("purge-child")).toEqual({ status: "completed", value: "child-result" });
			expect(parentCalls).toBe(2);
		} finally {
			hold.resolve();
			await engine.close();
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
