import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReplayTestEngine, InProcessEngine } from "@tome/agent";
import { waitForAnyChild, type WorkflowContext, type WorkflowDefinition } from "@tome/agent/engine";
import { describe, expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

describe("engine repair compatibility", () => {
	it.each(["memory", "replay", "single pass", "sqlite"])(
		"does not reuse an earlier named wait as a selection in %s",
		async (kind) => {
			const engine =
				kind === "sqlite"
					? await openNodeSqliteEngine(":memory:")
					: kind === "memory"
						? new InProcessEngine()
						: new ReplayTestEngine({ replayOnEveryStep: kind === "replay" });
			try {
				engine.register({
					workflows: [
						{
							name: "return-input",
							async run(_ctx, input) {
								return input;
							},
						},
						{
							name: "parent",
							async run(ctx) {
								await ctx.waitForChild("choice:0", "first");
								const choice = await waitForAnyChild(ctx, "choice", ["second"]);
								return choice.outcome.status === "completed" ? [choice.runId, choice.outcome.value] : null;
							},
						},
					],
					activities: {},
				});
				for (const id of ["first", "second"]) {
					await engine.startRun({ runId: id, workflow: "return-input", input: id });
					await engine.waitForRun(id, AbortSignal.timeout(2000));
				}
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				expect(await engine.waitForRun("parent", AbortSignal.timeout(2000))).toEqual({
					status: "completed",
					value: ["second", "second"],
				});
			} finally {
				await engine.close();
			}
		},
	);
	for (const legacy of [false, true]) {
		it(`keeps the first selected child across reopen${legacy ? " from legacy wait-child journal rows" : ""}`, async () => {
			const directory = mkdtempSync(join(tmpdir(), "tome-wait-any-"));
			const path = join(directory, "engine.sqlite");
			let engine = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
			let calls = 0;
			const childStarted = Promise.withResolvers<void>();
			const parent = (old: boolean): WorkflowDefinition => ({
				name: "parent",
				async run(ctx) {
					await ctx.startChild("slow", { runId: "slow", workflow: "child", input: { delay: 40 } });
					await ctx.startChild("fast", { runId: "fast", workflow: "child", input: { delay: 0 } });
					const selected = old
						? await Promise.race(
								["slow", "fast"].map((runId, index) =>
									ctx.waitForChild(`choice:${index}`, runId).then((outcome) => ({ runId, outcome })),
								),
							)
						: await waitForAnyChild(ctx, "choice", ["slow", "fast"]);
					const recorded = await ctx.step("record", "record", selected.runId);
					const now = await ctx.now("hold");
					await ctx.sleepUntil("hold", now + 160);
					return { selected: selected.runId, recorded };
				},
			});
			const child: WorkflowDefinition<{ delay: number }, string> = {
				name: "child",
				async run(ctx, input) {
					if (ctx.runId === "slow") childStarted.resolve();
					const now = await ctx.now("start");
					await ctx.sleepUntil("delay", now + input.delay);
					return ctx.runId;
				},
			};
			const activities = {
				record: async (runId: string) => {
					calls++;
					return runId;
				},
			};
			try {
				engine.register({ workflows: [parent(legacy), child], activities });
				await engine.startRun({ runId: "parent", workflow: "parent", input: null });
				await childStarted.promise;
				await engine.waitForRun("slow", AbortSignal.timeout(2_000));
				await new Promise((resolve) => setTimeout(resolve, 15));
				expect(
					(await engine.getRunHistory("parent")).some(
						(entry) => entry.stepKey === "step:record" && entry.value === "fast",
					),
				).toBe(true);
				await engine.close();
				engine = await openNodeSqliteEngine(path, { pollIntervalMs: 10 });
				engine.register({ workflows: [parent(false), child], activities });
				expect(await engine.waitForRun("parent", AbortSignal.timeout(2_000))).toEqual({
					status: "completed",
					value: { selected: "fast", recorded: "fast" },
				});
				expect(calls).toBe(1);
				expect(
					(await engine.getRunHistory("parent")).find((entry) => entry.kind === "wait_any_child")?.value,
				).toEqual({
					runId: "fast",
					outcome: { status: "completed", value: "fast" },
				});
			} finally {
				await engine.close();
				rmSync(directory, { recursive: true, force: true });
			}
		});
	}

	it("supports older workflow adapters without the optional primitive using their original child wait keys", async () => {
		const calls: string[] = [];
		const context: WorkflowContext = {
			runId: "old-adapter",
			signal: new AbortController().signal,
			now: async () => 0,
			uuid: async () => "id",
			step: async () => null,
			sleepUntil: async () => {},
			waitForSignal: async () => ({ kind: "timeout" }),
			nonCancellable: (fn) => fn(),
			startChild: async () => {
				throw new Error("unused");
			},
			async waitForChild(key, runId) {
				calls.push(key);
				return { status: "cancelled", reason: runId };
			},
		};
		expect(await waitForAnyChild(context, "choice", ["a", "b"])).toEqual({
			runId: "a",
			outcome: { status: "cancelled", reason: "a" },
		});
		expect(calls).toEqual(["choice:0", "choice:1"]);
		await expect(waitForAnyChild(context, "empty", [])).rejects.toThrow("at least one run");
	});
});
