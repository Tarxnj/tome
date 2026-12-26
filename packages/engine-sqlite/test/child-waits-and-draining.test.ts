import { expectCapability } from "../../../test/expect-present.ts";
import type { WorkflowDefinition } from "@tome/core/engine";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { describe, expect, it } from "vitest";
import { SqliteDurableEngine } from "../src/sqlite-engine.ts";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("child waits and draining", () => {
	it("drains a handed-off activity child without an explicit join after restart", async () => {
		const db = await openNodeSqliteDatabase(":memory:");
		const options = { hostTimers: false, concurrency: 1 };
		const worker: WorkflowDefinition = {
			name: "child",
			async run(wf) {
				await wf.waitForSignal("hold", [{ signal: "go", key: "k" }]);
				return "finished";
			},
		};
		try {
			const first = await SqliteDurableEngine.open(db, options);
			try {
				first.register({
					workflows: [{ name: "parent", run: (wf) => wf.step("launch", "delegate", null) }, worker],
					activities: {
						async delegate(_, ctx) {
							const child = await expectCapability(ctx, "startChild").startChild("job", {
								runId: "child",
								workflow: "child",
								input: null,
							});
							expectCapability(child, "handoff").handoff();
							return child.runId;
						},
					},
				});
				await first.startRun({ runId: "parent", workflow: "parent", input: null });
				await first.drive();
				expect((await first.getRunRecord("parent"))?.status).toBe("completing");
				expect((await first.getRunRecord("child"))?.status).toBe("suspended");
			} finally {
				await first.close();
			}
			const next = await SqliteDurableEngine.open(db, options);
			try {
				next.register({ workflows: [worker], activities: {} });
				await next.sendSignal({ runId: "child", signal: "go", key: "k", payload: true });
				await next.drive();
				expect(await next.getRun("child")).toEqual({ status: "completed", value: "finished" });
				expect(await next.getRun("parent")).toEqual({ status: "completed", value: "child" });
			} finally {
				await next.close();
			}
		} finally {
			await db.close();
		}
	});

	it.each([1, 2])("cancels only unfinished owned children on manual success from v%i", async (version) => {
		const engine = await openNodeSqliteEngine(":memory:", { hostTimers: false, concurrency: 1 });
		const job = { workflow: "child", input: null };
		try {
			engine.register({
				workflows: [
					{ name: "child", run: async () => "finished" },
					{
						name: "branch",
						async run(wf) {
							await wf.startChild("nested", { ...job, runId: "nested" });
							return "finished";
						},
					},
					{ name: "parent", version: 1, run: async () => null },
					{
						name: "parent",
						version: 2,
						supervision: "manual",
						async run(wf) {
							await wf.startChild("owned", { ...job, runId: "owned" });
							await wf.startChild("detached", {
								runId: "detached",
								workflow: "branch",
								input: null,
								parentClosePolicy: "abandon",
							});
							return "done";
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "parent", workflow: "parent", input: null, version });
			if (version === 1) await engine.migrateRun("parent", { toVersion: 2, migrate: () => ({}) });
			await engine.drive();
			expect(await engine.getRun("parent")).toEqual({ status: "completed", value: "done" });
			expect(await engine.getRun("detached")).toEqual({ status: "completed", value: "finished" });
			expect(await engine.getRun("owned")).toMatchObject({ status: "cancelled" });
			expect(await engine.getRun("nested")).toMatchObject({ status: "cancelled" });
		} finally {
			await engine.close();
		}
	});

	it("settles cleanly when child.cancel() is called after child.result() in the same pass", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			engine.register({
				workflows: [
					{
						name: "child-wait",
						async run(wf) {
							await wf.waitForSignal("hold", [{ signal: "never", key: "k" }]);
							return "never";
						},
					},
					{
						name: "parent-cancel-after-result",
						async run(wf) {
							const child = await wf.startChild("c", {
								runId: "c-after-result",
								workflow: "child-wait",
								input: null,
							});
							const pending = child.result();
							await wf.step("sync", "noop", null);
							await child.cancel("abort child");
							const outcome = await pending;
							return outcome.status;
						},
					},
				],
				activities: {
					noop: async () => "ok",
				},
			});
			await engine.startRun({ runId: "p-after-result", workflow: "parent-cancel-after-result", input: null });
			const outcome = await Promise.race([
				engine.waitForRun("p-after-result"),
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new Error("Parent hung on cancelled child.result()")), 800),
				),
			]);
			expect(outcome).toEqual({ status: "completed", value: "cancelled" });
		} finally {
			await engine.close();
		}
	});

	it("does not deadlock cancelling a grandchild from an active activity under concurrency 1", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 });
		try {
			const grandParked = Promise.withResolvers<void>();
			engine.register({
				workflows: [
					{
						name: "grandchild-flow",
						async run(wf) {
							await wf.step("g-step", "markGrand", null);
							try {
								await wf.waitForSignal("never", [{ signal: "never", key: "k" }]);
							} finally {
								await expectCapability(wf, "withCleanup").withCleanup(async (c) => {
									await c.step("g-clean", "cleanGrand", null);
								});
							}
							return "g";
						},
					},
					{
						name: "child-flow",
						async run(wf) {
							const g = await wf.startChild("g", {
								runId: "grand-1",
								workflow: "grandchild-flow",
								input: null,
								parentClosePolicy: "cancel",
							});
							return (await g.result()).status;
						},
					},
					{
						name: "parent-flow",
						async run(wf) {
							return wf.step("act", "runParentAct", null);
						},
					},
				],
				activities: {
					markGrand: async () => {
						grandParked.resolve();
						return "ok";
					},
					cleanGrand: async () => "cleaned",
					runParentAct: async (_input, act) => {
						const c = await expectCapability(act, "startChild").startChild("c", {
							runId: "child-1",
							workflow: "child-flow",
							input: null,
							parentClosePolicy: "cancel",
						});
						const pending = c.result();
						await grandParked.promise;
						await expect.poll(async () => (await engine.getRunRecord("grand-1"))?.status).toBe("suspended");
						await c.cancel("stop subtree");
						await pending.catch(() => {});
						return "cancelled-subtree";
					},
				},
			});
			await engine.startRun({ runId: "parent-c1", workflow: "parent-flow", input: null });
			const outcome = await Promise.race([
				engine.waitForRun("parent-c1"),
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new Error("Grandchild cancel deadlocked under concurrency 1")), 1500),
				),
			]);
			expect(outcome).toEqual({ status: "completed", value: "cancelled-subtree" });
		} finally {
			await engine.close();
		}
	});

	it("does not deadlock engine.close() on unawaited actCtx.startChild().result() or strand unawaited children under supervision drain", async () => {
		const engine1 = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 });
		engine1.register({
			workflows: [
				{
					name: "sleep-child",
					async run(wf) {
						await wf.waitForSignal("w", [{ signal: "never", key: "k" }]);
						return "done";
					},
				},
				{
					name: "race-act-parent",
					async run(wf) {
						return wf.step("s", "raceAct", null);
					},
				},
			],
			activities: {
				raceAct: async (_input, act) => {
					const c = await expectCapability(act, "startChild").startChild("c", {
						runId: "unawaited-result-child",
						workflow: "sleep-child",
						input: null,
					});
					void c.result().catch(() => {});
					return "returned-early";
				},
			},
		});
		await engine1.startRun({ runId: "p-close-test", workflow: "race-act-parent", input: null });
		await expect.poll(async () => (await engine1.getRunRecord("p-close-test"))?.status).toBe("completed");
		await Promise.race([
			engine1.close(),
			new Promise<never>((_, reject) => setTimeout(() => reject(new Error("engine.close() deadlocked")), 1000)),
		]);

		const engine2 = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 10 });
		try {
			engine2.register({
				workflows: [
					{
						name: "queued-child",
						async run() {
							return "child-ok";
						},
					},
					{
						name: "drain-parent",
						supervision: "drain",
						async run(wf) {
							return wf.step("s", "spawnUnawaited", null);
						},
					},
				],
				activities: {
					spawnUnawaited: async (_input, act) => {
						await expectCapability(act, "startChild").startChild("c", {
							runId: "stranded-child",
							workflow: "queued-child",
							input: null,
						});
						return "ok";
					},
				},
			});
			await engine2.startRun({ runId: "p-drain-test", workflow: "drain-parent", input: null });
			const outcome = await Promise.race([
				engine2.waitForRun("p-drain-test"),
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new Error("supervision drain parent deadlocked")), 1000),
				),
			]);
			expect(outcome).toEqual({ status: "completed", value: "ok" });
		} finally {
			await engine2.close();
		}
	});

	it("preserves non-parent waitForChild outcome in the waiter journal even if purgeSettledRuns deletes the target", async () => {
		let clock = 10_000;
		const db = await openNodeSqliteDatabase(":memory:");
		const engine = await SqliteDurableEngine.open(db, { hostTimers: false, now: () => clock, ownsDb: true });
		try {
			engine.register({
				workflows: [
					{
						name: "target-flow",
						async run(wf) {
							await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
							return "target-value";
						},
					},
					{
						name: "observer-flow",
						async run(wf) {
							const res = await wf.waitForChild("obs", "independent-target");
							return res.status === "completed" ? res.value : res.status;
						},
					},
				],
				activities: {},
			});
			await engine.startRun({ runId: "independent-target", workflow: "target-flow", input: null });
			await engine.startRun({ runId: "observer-run", workflow: "observer-flow", input: null });
			await engine.drive();
			expect((await engine.getRunRecord("observer-run"))?.status).toBe("suspended");

			expect(await engine.sendSignal({ runId: "independent-target", signal: "go", key: "k", payload: true })).toBe(
				"delivered",
			);
			const worker2 = await SqliteDurableEngine.open(db, { hostTimers: false, now: () => clock });
			worker2.register({
				workflows: [
					{
						name: "target-flow",
						async run(wf) {
							await wf.waitForSignal("go", [{ signal: "go", key: "k" }]);
							return "target-value";
						},
					},
				],
				activities: {},
			});
			await worker2.drive();
			expect(await worker2.getRun("independent-target")).toEqual({ status: "completed", value: "target-value" });
			clock += 5_000;
			const purged = await worker2.purgeSettledRuns({ olderThanMs: 0 });
			expect(purged).toBe(1);
			await worker2.close();

			await engine.drive();
			expect(await engine.getRun("observer-run")).toEqual({ status: "completed", value: "target-value" });
		} finally {
			await engine.close();
		}
	});
});
