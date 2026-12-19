import { InProcessEngine, ReplayTestEngine } from "@tome/agent/engine";
import type { RunTerminalParticipant, WorkflowDefinition } from "@tome/core/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

const factories = [
	{ name: "in-process", open: async () => new InProcessEngine() },
	{ name: "replay-test", open: async () => new ReplayTestEngine() },
	{ name: "SQLite", open: () => openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 10 }) },
];

for (const factory of factories) {
	it(`${factory.name} rejects concurrent attempts to own the same child`, async () => {
		const engine = await factory.open();
		engine.register({
			workflows: [
				{
					name: "parent",
					supervision: "drain",
					async run(wf) {
						await wf.startChild("shared", { runId: "shared", workflow: "child", input: null });
						return "owner body";
					},
				},
				{
					name: "child",
					async run(wf) {
						await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
						return null;
					},
				},
			],
			activities: {},
		});
		try {
			await Promise.all(
				["first", "second"].map((runId) => engine.startRun({ runId, workflow: "parent", input: null })),
			);
			await expect
				.poll(async () => (await engine.listRunRecords()).filter((run) => run.status === "failed").length)
				.toBe(1);
			const owner = (await engine.getRunRecord("shared"))?.parentRunId;
			expect(owner).toBeDefined();
			if (owner === undefined) throw new Error("Missing owning run");
			expect((await engine.getRunRecord(owner))?.status).toBe("completing");
			expect(await engine.getRun("shared")).toEqual({ status: "running" });
		} finally {
			await engine.close();
		}
	});
	it(`${factory.name} rejects an ancestor through an inherited supervised child`, async () => {
		const engine = await factory.open();
		engine.register({
			workflows: [
				{
					name: "outer",
					supervision: "drain",
					async run(wf) {
						await wf.startChild("inner", { runId: "inner", workflow: "inner", input: null });
						return "outer";
					},
				},
				{
					name: "inner",
					async run(wf) {
						await wf.startChild("ancestor", { runId: "outer", workflow: "outer", input: null });
						return null;
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ runId: "outer", workflow: "outer", input: null });
			expect(await engine.waitForRun("outer")).toEqual({ status: "completed", value: "outer" });
			const inner = await engine.getRun("inner");
			expect(inner?.status).toBe("failed");
			if (inner?.status === "failed") expect(inner.error.message).toMatch(/ancestor/);
		} finally {
			await engine.close();
		}
	});
}

for (const factory of factories)
	describe(`${factory.name} automatic supervision`, () => {
		it("holds the body outcome and concurrency key while owned descendants drain, excluding detached work", async () => {
			const engine = await factory.open();
			let bodies = 0;
			const order: string[] = [];
			const tree: WorkflowDefinition<{ depth: number }, string> = {
				name: "tree",
				async run(wf, input) {
					if (input.depth > 0) {
						await wf.startChild("child", {
							runId: `${wf.runId}:child`,
							workflow: "tree",
							input: { depth: input.depth - 1 },
							concurrencyKey: "tree",
						});
						return "branch";
					}
					await wf.waitForSignal("release", [{ signal: "go", key: "go" }]);
					return "leaf";
				},
			};
			engine.register({
				workflows: [
					tree,
					{
						name: "parent",
						supervision: "drain",
						async run(wf) {
							bodies++;
							await wf.startChild("owned", {
								runId: "owned",
								workflow: "tree",
								input: { depth: 1 },
								concurrencyKey: "tree",
							});
							await wf.startChild("detached", {
								runId: "detached",
								workflow: "tree",
								input: { depth: 0 },
								parentClosePolicy: "abandon",
							});
							return "body result";
						},
					},
					{
						name: "later",
						async run() {
							order.push("later");
							return null;
						},
					},
				],
				activities: {},
			});
			try {
				await engine.startRun({ runId: "parent", workflow: "parent", input: null, concurrencyKey: "tree" });
				await expect.poll(async () => (await engine.getRunRecord("parent"))?.status).toBe("completing");
				await expect.poll(async () => (await engine.getRunRecord("owned:child"))?.supervision).toBe("drain");
				expect((await engine.getRunRecord("parent"))?.candidateOutcome).toEqual({
					status: "completed",
					value: "body result",
				});
				expect((await engine.getRunRecord("detached"))?.parentClosePolicy).toBe("abandon");
				expect(await engine.getRun("parent")).toEqual({ status: "running" });
				const bodyCalls = bodies;
				await engine.startRun({ runId: "later", workflow: "later", input: null, concurrencyKey: "tree" });
				expect((await engine.getRunRecord("later"))?.status).toBe("queued");
				await engine.sendSignal({ runId: "owned:child", signal: "go", key: "go", payload: null });
				expect(await engine.waitForRun("parent")).toEqual({ status: "completed", value: "body result" });
				expect(bodies).toBe(bodyCalls);
				await engine.waitForRun("later");
				expect(order).toEqual(["later"]);
				expect(await engine.getRun("detached")).toEqual({ status: "running" });
			} finally {
				await engine.close();
			}
		});

		for (const ending of ["failure", "cancel"] as const)
			it(`drains cancellation cleanup before publishing parent ${ending}`, async () => {
				const engine = await factory.open();
				const entered = Promise.withResolvers<void>();
				const cleaning = Promise.withResolvers<void>();
				const finish = Promise.withResolvers<void>();
				engine.register({
					workflows: [
						{
							name: "parent",
							supervision: "drain",
							async run(wf) {
								await wf.startChild("child", { runId: "child", workflow: "child", input: null });
								if (ending === "failure") {
									await wf.waitForSignal("end", [{ signal: "end", key: "end" }]);
									throw new Error("body failed");
								}
								return "body result";
							},
						},
						{
							name: "child",
							async run(wf) {
								try {
									await wf.step("entered", "entered", null);
									await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
									return null;
								} catch (error) {
									if (wf.signal.aborted) await wf.nonCancellable(() => wf.step("cleanup", "cleanup", null));
									throw error;
								}
							},
						},
					],
					activities: {
						entered: async () => {
							entered.resolve();
							return null;
						},
						cleanup: async () => {
							cleaning.resolve();
							await finish.promise;
							return null;
						},
					},
				});
				try {
					await engine.startRun({ runId: "parent", workflow: "parent", input: null });
					await entered.promise;
					let cancelling: Promise<unknown> | undefined;
					if (ending === "failure")
						await engine.sendSignal({ runId: "parent", signal: "end", key: "end", payload: null });
					else {
						await expect.poll(async () => (await engine.getRunRecord("parent"))?.status).toBe("completing");
						cancelling = engine.cancelRun("parent", "stop");
					}
					await cleaning.promise;
					expect(await engine.getRun("parent")).toEqual({ status: "running" });
					finish.resolve();
					const result = await engine.waitForRun("parent");
					expect(result).toEqual(
						ending === "failure"
							? { status: "failed", error: { message: "body failed" } }
							: { status: "cancelled", reason: "stop" },
					);
					await cancelling;
					expect((await engine.getRun("child"))?.status).toBe("cancelled");
				} finally {
					finish.resolve();
					await engine.close();
				}
			});

		it("preserves a successful body result when an owned child fails", async () => {
			const engine = await factory.open();
			engine.register({
				workflows: [
					{
						name: "parent",
						supervision: "drain",
						async run(wf) {
							await wf.startChild("child", { runId: "child", workflow: "child", input: null });
							return "parent result";
						},
					},
					{
						name: "child",
						async run() {
							throw new Error("child failed");
						},
					},
				],
				activities: {},
			});
			try {
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				expect(await engine.waitForRun("parent")).toEqual({ status: "completed", value: "parent result" });
				expect((await engine.getRun("child"))?.status).toBe("failed");
			} finally {
				await engine.close();
			}
		});

		it("rejects ownership collisions and ancestor children without cancelling independent work", async () => {
			const engine = await factory.open();
			engine.register({
				workflows: [
					{
						name: "hold",
						async run(wf) {
							await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
							return null;
						},
					},
					{
						name: "collision",
						supervision: "drain",
						async run(wf) {
							await wf.startChild("existing", { runId: "independent", workflow: "hold", input: null });
							return null;
						},
					},
					{
						name: "ancestor",
						supervision: "drain",
						async run(wf) {
							await wf.startChild("self", { runId: wf.runId, workflow: "ancestor", input: null });
							return null;
						},
					},
				],
				activities: {},
			});
			try {
				await engine.startRun({ runId: "independent", workflow: "hold", input: null });
				for (const workflow of ["collision", "ancestor"]) {
					await engine.startRun({ runId: workflow, workflow, input: null });
					const result = await engine.waitForRun(workflow);
					expect(result.status).toBe("failed");
					if (result.status === "failed") expect(result.error.message).toMatch(/ownership|ancestor/);
				}
				expect(await engine.getRun("independent")).toEqual({ status: "running" });
			} finally {
				await engine.close();
			}
		});

		it("drains an owned child when the workflow omits supervision", async () => {
			const engine = await factory.open();
			engine.register({
				workflows: [
					{
						name: "parent",
						async run(wf) {
							await wf.startChild("child", { runId: "child", workflow: "child", input: null });
							return "finished";
						},
					},
					{
						name: "child",
						async run(wf) {
							await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
							return null;
						},
					},
				],
				activities: {},
			});
			try {
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				await expect.poll(async () => (await engine.getRunRecord("parent"))?.status).toBe("completing");
				await engine.sendSignal({ runId: "child", signal: "hold", key: "hold", payload: null });
				expect(await engine.waitForRun("parent")).toEqual({ status: "completed", value: "finished" });
			} finally {
				await engine.close();
			}
		});
	});

for (const kind of ["in-process", "replay-test"] as const)
	it(`${kind} prepares every terminal participant before adopting memory changes`, async () => {
		const applied: string[] = [];
		let allow = false;
		let bodyCalls = 0;
		const participant: RunTerminalParticipant = {
			beforeTerminal(transition, scope) {
				if (scope.kind !== "memory") throw new Error("Expected memory");
				scope.stage(() => applied.push(transition.runId));
			},
		};
		const refusing: RunTerminalParticipant = {
			beforeTerminal() {
				if (!allow) throw new Error("retry retirement");
			},
		};
		const options = { terminalParticipants: [participant, refusing] };
		const engine = kind === "in-process" ? new InProcessEngine(options) : new ReplayTestEngine(options);
		engine.register({
			workflows: [
				{
					name: "job",
					supervision: "drain",
					async run() {
						bodyCalls++;
						return "held";
					},
				},
			],
			activities: {},
		});
		try {
			await engine.startRun({ runId: "job", workflow: "job", input: null });
			await expect.poll(async () => (await engine.getRunRecord("job"))?.status).toBe("completing");
			expect(applied).toEqual([]);
			allow = true;
			expect(await engine.waitForRun("job")).toEqual({ status: "completed", value: "held" });
			expect(bodyCalls).toBe(1);
			expect(applied).toEqual(["job"]);
		} finally {
			allow = true;
			await engine.close();
		}
	});
