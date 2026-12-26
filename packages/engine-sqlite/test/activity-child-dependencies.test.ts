import { expectPresent } from "../../../test/expect-present.ts";
import type { ActivityContext, WorkflowDefinition } from "@tome/agent/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("single-worker activity child dependencies", () => {
	it("lends one slot through recorded external waits while keeping unrelated work queued", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 });
		const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
		const entered: number[] = [];
		let unrelated = false;
		const workflows: readonly WorkflowDefinition[] = [
			{ name: "parent", run: (ctx) => ctx.step("outer", "outer", null) },
			{
				name: "owned",
				async run(ctx) {
					return await Promise.all([ctx.waitForChild("a", "external-0"), ctx.waitForChild("b", "external-1")]);
				},
			},
			{
				name: "external",
				async run(ctx, input: number) {
					await ctx.waitForSignal("go", [{ signal: "go", key: "go" }]);
					return await ctx.step("work", "work", input);
				},
			},
			{ name: "unrelated", run: (ctx) => ctx.step("other", "other", null) },
		];
		engine.register({
			workflows,
			activities: {
				outer: async (_: null, activity: ActivityContext) => {
					if (!activity.startChild) throw new Error("Activity children unavailable");
					return await (
						await activity.startChild("owned", { runId: "owned", workflow: "owned", input: null })
					).result();
				},
				work: async (index: number) => {
					entered.push(index);
					await expectPresent(gates[index]).promise;
					return index;
				},
				other: async () => {
					unrelated = true;
					return null;
				},
			},
		});
		try {
			for (const index of [0, 1]) {
				await engine.startRun({ runId: `external-${index}`, workflow: "external", input: index });
				await expect.poll(async () => (await engine.getRunRecord(`external-${index}`))?.status).toBe("suspended");
			}
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			await expect.poll(async () => (await engine.getRunRecord("owned"))?.status).toBe("suspended");
			await engine.startRun({ runId: "other", workflow: "unrelated", input: null });
			for (const index of [0, 1])
				await engine.sendSignal({ runId: `external-${index}`, signal: "go", key: "go", payload: null });
			await expect.poll(() => entered.length).toBe(1);
			expect(unrelated).toBe(false);
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(entered).toEqual([0]);
			expectPresent(gates[0]).resolve();
			await expect.poll(() => entered.length).toBe(2);
			expect(unrelated).toBe(false);
			expectPresent(gates[1]).resolve();
			expect((await engine.waitForRun("parent")).status).toBe("completed");
			expect((await engine.waitForRun("other")).status).toBe("completed");
		} finally {
			for (const gate of gates) gate.resolve();
			await engine.close();
		}
	});

	it("follows dynamically recorded transitive waiter dependencies", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 });
		engine.register({
			workflows: [
				{ name: "parent", run: (ctx) => ctx.step("outer", "outer", null) },
				{ name: "owned", run: (ctx) => ctx.waitForChild("first", "external") },
				{
					name: "external",
					async run(ctx) {
						await ctx.waitForSignal("go", [{ signal: "go", key: "go" }]);
						return await ctx.waitForChild("deep", "deep");
					},
				},
				{ name: "deep", run: (ctx) => ctx.waitForSignal("go", [{ signal: "go", key: "go" }]) },
			],
			activities: {
				outer: async (_: null, activity: ActivityContext) => {
					if (!activity.startChild) throw new Error("Activity children unavailable");
					return await (
						await activity.startChild("owned", { runId: "owned", workflow: "owned", input: null })
					).result();
				},
			},
		});
		try {
			for (const runId of ["deep", "external"]) {
				await engine.startRun({ runId, workflow: runId, input: null });
				await expect.poll(async () => (await engine.getRunRecord(runId))?.status).toBe("suspended");
			}
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			await expect.poll(async () => (await engine.getRunRecord("owned"))?.status).toBe("suspended");
			await engine.sendSignal({ runId: "external", signal: "go", key: "go", payload: null });
			await expect
				.poll(async () => (await engine.getRunHistory("external")).some((entry) => entry.kind === "signal"))
				.toBe(true);
			await expect.poll(async () => (await engine.getRunRecord("external"))?.status).toBe("suspended");
			await engine.sendSignal({ runId: "deep", signal: "go", key: "go", payload: "deep-result" });
			expect(await engine.waitForRun("parent")).toEqual({
				status: "completed",
				value: {
					status: "completed",
					value: {
						status: "completed",
						value: {
							status: "completed",
							value: { kind: "signal", signal: "go", key: "go", value: "deep-result" },
						},
					},
				},
			});
		} finally {
			await engine.close();
		}
	});

	it("drains owned cancellation without adopting or blocking on an active external dependency", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 });
		const gate = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		let cleanups = 0;
		let activeCleanups = 0;
		let maxCleanups = 0;
		engine.register({
			workflows: [
				{ name: "parent", run: (ctx) => ctx.step("outer", "outer", null) },
				{
					name: "owned",
					async run(ctx) {
						try {
							return await ctx.waitForChild("join", "external");
						} catch (error) {
							if (ctx.signal.aborted) await ctx.nonCancellable(() => ctx.step("cleanup", "cleanup", null));
							throw error;
						}
					},
				},
				{
					name: "external",
					async run(ctx) {
						await ctx.waitForSignal("go", [{ signal: "go", key: "go" }]);
						return await ctx.step("work", "work", null);
					},
				},
			],
			activities: {
				outer: async (_: null, activity: ActivityContext) => {
					if (!activity.startChild) throw new Error("Activity children unavailable");
					const first = await activity.startChild("first", { runId: "owned-0", workflow: "owned", input: null });
					const second = await activity.startChild("second", { runId: "owned-1", workflow: "owned", input: null });
					return await Promise.all([first.result(), second.result()]);
				},
				work: async () => {
					entered.resolve();
					await gate.promise;
					return "external-result";
				},
				cleanup: async () => {
					maxCleanups = Math.max(maxCleanups, ++activeCleanups);
					await new Promise((resolve) => setTimeout(resolve, 10));
					activeCleanups--;
					cleanups++;
					return null;
				},
			},
		});
		try {
			await engine.startRun({ runId: "external", workflow: "external", input: null });
			await expect.poll(async () => (await engine.getRunRecord("external"))?.status).toBe("suspended");
			await engine.startRun({ runId: "parent", workflow: "parent", input: null });
			for (const runId of ["owned-0", "owned-1"]) {
				await expect.poll(async () => (await engine.getRunRecord(runId))?.status).toBe("suspended");
			}
			await engine.sendSignal({ runId: "external", signal: "go", key: "go", payload: null });
			await entered.promise;
			await engine.cancelRun("parent", "stop owner");
			expect((await engine.waitForRun("owned-0")).status).toBe("cancelled");
			expect((await engine.waitForRun("owned-1")).status).toBe("cancelled");
			expect(cleanups).toBe(2);
			expect(maxCleanups).toBe(1);
			expect(await engine.getRun("external")).toEqual({ status: "running" });
			expect((await engine.getRunRecord("external"))?.cancelRequested).toBe(false);
			gate.resolve();
			expect(await engine.waitForRun("external")).toEqual({ status: "completed", value: "external-result" });
		} finally {
			gate.resolve();
			await engine.close();
		}
	});
});
