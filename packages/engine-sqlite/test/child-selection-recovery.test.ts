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
			const start = 1000;
			const slowAt = start + 40;
			const resumeAt = start + 160;
			let clock = start;
			const options = { now: () => clock, hostTimers: false };
			let engine = await openNodeSqliteEngine(path, options);
			let calls = 0;
			const parent = (old: boolean): WorkflowDefinition => ({
				name: "parent",
				async run(ctx) {
					await ctx.startChild("slow", { runId: "slow", workflow: "child", input: slowAt });
					await ctx.startChild("fast", { runId: "fast", workflow: "child", input: start });
					const selected = old
						? await Promise.race(
								["slow", "fast"].map((runId, index) =>
									ctx.waitForChild(`choice:${index}`, runId).then((outcome) => ({ runId, outcome })),
								),
							)
						: await waitForAnyChild(ctx, "choice", ["slow", "fast"]);
					const recorded = await ctx.step("record", "record", selected.runId);
					await ctx.sleepUntil("hold", resumeAt);
					return { selected: selected.runId, recorded };
				},
			});
			const child: WorkflowDefinition<number, string> = {
				name: "child",
				async run(ctx, readyAt) {
					await ctx.sleepUntil("delay", readyAt);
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
				expect(await engine.drive()).toMatchObject({ at: slowAt });
				clock = slowAt;
				expect(await engine.drive()).toMatchObject({ at: resumeAt });
				expect(await engine.getRunRecord("slow")).toMatchObject({ status: "completed" });
				expect(await engine.getRunRecord("parent")).toMatchObject({ status: "suspended" });
				expect(
					(await engine.getRunHistory("parent")).some(
						(entry) => entry.stepKey === "step:record" && entry.value === "fast",
					),
				).toBe(true);
				await engine.close();
				engine = await openNodeSqliteEngine(path, options);
				engine.register({ workflows: [parent(false), child], activities });
				clock = resumeAt;
				await engine.drive();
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
