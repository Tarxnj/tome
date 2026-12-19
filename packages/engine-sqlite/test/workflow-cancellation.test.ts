import type { WorkflowDefinition } from "@tome/agent/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("SQLite workflow cancellation", () => {
	it("keeps children cancellable after starting them inside a nonCancellable scope", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			const childStarted = Promise.withResolvers<void>();
			let childAborted = false;

			const childWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "c1.child",
				async run(ctx) {
					await ctx.step("block", "blockUntilAbort", null);
					return "should-not-finish";
				},
			};
			const parentWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "c1.parent",
				async run(ctx) {
					await ctx.nonCancellable(async () => {
						await ctx.startChild("chain", {
							runId: "c1-child",
							workflow: "c1.child",
							input: {},
							parentClosePolicy: "abandon",
						});
					});
					return "parent-ok";
				},
			};

			engine.register({
				workflows: [parentWf, childWf],
				activities: {
					blockUntilAbort: async (_input, actCtx) => {
						childStarted.resolve();
						await new Promise<void>((_resolve, reject) => {
							actCtx.signal.addEventListener(
								"abort",
								() => {
									childAborted = true;
									reject(actCtx.signal.reason ?? new Error("Aborted"));
								},
								{ once: true },
							);
						});
						return null;
					},
				},
			});

			await engine.startRun({ runId: "c1-parent", workflow: "c1.parent", input: {} });
			expect(await engine.waitForRun("c1-parent")).toEqual({ status: "completed", value: "parent-ok" });

			await childStarted.promise;
			expect(await engine.cancelRun("c1-child", "stop-child")).toBe("cancelled");
			const childOutcome = await engine.waitForRun("c1-child");
			expect(childOutcome.status).toBe("cancelled");
			expect(childAborted).toBe(true);
		} finally {
			await engine.close();
		}
	});

	it("cancelling a child inside a workflow at concurrency=1 does not deadlock, and worker=false cancel does not hang", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { concurrency: 1, pollIntervalMs: 15 });
		try {
			const childWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "h5.child",
				async run(ctx) {
					await ctx.waitForSignal("never", [{ signal: "never", key: "k" }]);
					return "never";
				},
			};
			const parentWf: WorkflowDefinition<Record<string, never>, string> = {
				name: "h5.parent",
				async run(ctx) {
					const child = await ctx.startChild("c", {
						runId: "h5-child",
						workflow: "h5.child",
						input: {},
						concurrencyKey: "child-group",
					});
					await child.cancel("stop");
					return "parent-finished";
				},
			};
			engine.register({ workflows: [parentWf, childWf], activities: {} });
			await engine.startRun({ runId: "h5-parent", workflow: "h5.parent", input: {} });
			expect(await engine.waitForRun("h5-parent")).toEqual({ status: "completed", value: "parent-finished" });
			expect((await engine.getRunRecord("h5-child"))?.concurrencyKey).toBe("child-group");
			expect((await engine.waitForRun("h5-child")).status).toBe("cancelled");
		} finally {
			await engine.close();
		}

		const apiEngine = await openNodeSqliteEngine(":memory:", { worker: false, pollIntervalMs: 15 });
		try {
			apiEngine.register({
				workflows: [
					{
						name: "h5.api",
						async run() {
							return "x";
						},
					},
				],
				activities: {},
			});
			await apiEngine.startRun({ runId: "h5-queued", workflow: "h5.api", input: {} });
			expect(await apiEngine.cancelRun("h5-queued", "api-abort")).toBe("cancelled");
			expect((await apiEngine.getRun("h5-queued"))?.status).toBe("cancelled");
		} finally {
			await apiEngine.close();
		}
	});

	it("step timeoutMs enforces timeout even when the activity ignores AbortSignal", async () => {
		const engine = await openNodeSqliteEngine(":memory:", { pollIntervalMs: 15 });
		try {
			const wf: WorkflowDefinition<Record<string, never>, string> = {
				name: "m2.wf",
				async run(ctx) {
					return (await ctx.step("hang", "hang", null, { timeoutMs: 35, retry: { maxAttempts: 1 } })) as string;
				},
			};
			engine.register({
				workflows: [wf],
				activities: {
					hang: () => new Promise<string>(() => {}),
				},
			});

			await engine.startRun({ runId: "m2-run", workflow: "m2.wf", input: {} });
			const out = await engine.waitForRun("m2-run");
			expect(out.status).toBe("failed");
			if (out.status === "failed") {
				expect(out.error.message).toContain("timed out");
			}
		} finally {
			await engine.close();
		}
	});
});
