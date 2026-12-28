import type { ActivityContext, WorkflowDefinition, WorkflowContext } from "@tome/core/engine";
import { expect, it, describe } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";
import { defineSignal } from "../src/engine/signal-definitions.ts";
import { Type } from "typebox";

const task = { runId: "job", workflow: "execute", input: null };
const work: WorkflowDefinition = { name: "execute", run: (wf) => wf.step("do", "perform", null) };
const send = { runId: "job", signal: "next", key: "1", payload: true };

const engines = [
	{ name: "in-process", Engine: InProcessEngine },
	{ name: "replay", Engine: ReplayTestEngine },
];
describe.each(engines)("$name activity lifetime", ({ Engine }) => {
	it("observes activity rejection even when a synchronous shutdown wins", async () => {
		const engine = new Engine();
		engine.register({
			workflows: [work],
			activities: {
				async perform() {
					void engine.close();
					throw new Error("late activity failure");
				},
			},
		});
		try {
			await engine.startRun(task);
			expect(await engine.waitForRun("job")).toMatchObject({ status: "cancelled" });
			await new Promise((resolve) => setImmediate(resolve));
		} finally {
			await engine.close();
		}
	});

	it("rejects a second commit, a nested commit and late commits on a completed activity", async () => {
		const engine = new Engine();
		const seen: ActivityContext[] = [];
		engine.register({
			workflows: [work],
			activities: {
				async perform(_, ctx) {
					if (!ctx.commit) throw new Error("missing commit");
					seen.push(ctx);
					const commit = ctx.commit;
					await commit(async () => {
						await expect(commit(async () => "wrong")).rejects.toThrow(/nest/);
						return "saved";
					});
					await expect(commit(async () => "second")).rejects.toThrow(/already committed/);
					return "ignored";
				},
			},
		});
		try {
			await engine.startRun(task);
			expect(await engine.waitForRun("job")).toEqual({ status: "completed", value: "saved" });
			expect(seen.length).toBe(1);
			const current = seen[0];
			if (!current?.commit) throw new Error("missing activity");
			current.heartbeat?.();
			await expect(current.commit(async () => null)).rejects.toThrow(/completed/);
		} finally {
			await engine.close();
		}
	});

	it("stops the run after the final activity commit when cleanup closes the engine", async () => {
		const engine = new Engine();
		let stored = false;
		engine.register({
			workflows: [work],
			activities: {
				async perform(_, ctx) {
					await ctx.commit?.(async () => {
						stored = true;
						return "saved";
					});
					void engine.close();
					return "late";
				},
			},
		});
		try {
			await engine.startRun(task);
			expect(await engine.waitForRun("job")).toMatchObject({ status: "cancelled" });
			expect(stored).toBe(true);
		} finally {
			await engine.close();
		}
	});

	it("rejects unknown work and a missing child, and ignores signals after closing", async () => {
		const engine = new Engine();
		engine.register({
			workflows: [
				work,
				{
					name: "read",
					async run(ctx) {
						await expect(ctx.waitForAnyChild?.("none", [])).rejects.toThrow(/at least one/);
						await expect(ctx.waitForChild("one", "absent")).rejects.toThrow(/Unknown run/);
						return true;
					},
				},
			],
			activities: {},
		});
		try {
			expect(await engine.sendSignal(send)).toBe("not_found");
			if (engine instanceof ReplayTestEngine) {
				expect(engine.journalKeys("job")).toEqual([]);
				expect(engine.replayCount("job")).toBe(0);
			}
			await engine.startRun(task);
			expect(await engine.waitForRun("job")).toMatchObject({
				status: "failed",
				error: { message: "Unknown activity: perform" },
			});
			await engine.startRun({ workflow: "read", runId: "reader", input: null });
			expect(await engine.waitForRun("reader")).toEqual({ status: "completed", value: true });
		} finally {
			await engine.close();
		}
		expect(await engine.sendSignal(send)).toBe("closed");
		await expect(engine.startRun(task)).rejects.toThrow(/closed/);
	});

	it("keeps a signal wait open after delivery to a different address", async () => {
		const engine = new Engine();
		const ready = Promise.withResolvers<void>();
		engine.register({
			activities: {},
			workflows: [
				{
					name: "execute",
					async run(ctx) {
						const wake = ctx.waitForSignal("wait", [{ signal: "next", key: "1" }]);
						ready.resolve();
						return (await wake).kind;
					},
				},
			],
		});
		try {
			await engine.startRun(task);
			await ready.promise;
			expect(await engine.sendSignal({ ...send, key: "2" })).toBe("delivered");
			expect(await engine.getRun("job")).toEqual({ status: "running" });
			expect(await engine.sendSignal(send)).toBe("delivered");
			expect(await engine.waitForRun("job")).toEqual({ status: "completed", value: "signal" });
		} finally {
			await engine.close();
		}
	});
});

it("rejects invalid retention and empty signal names before starting work", () => {
	expect(() => defineSignal({ name: "  ", schema: Type.Number() })).toThrow(/Signal name/);
	for (const cap of [-1, Number.NaN, 0.5])
		expect(() => new InProcessEngine({ maxSettledRuns: cap })).toThrow(/maxSettledRuns/);
});

describe.each(engines)("$name workflow context", ({ Engine }) => {
	it("stops a detached context from running a step or accepting a new child after returning", async () => {
		const engine = new Engine();
		let ran = 0;
		const ready = Promise.withResolvers<WorkflowContext>();
		engine.register({
			workflows: [
				{
					name: "execute",
					async run(ctx) {
						ready.resolve(ctx);
						return "finished";
					},
				},
			],
			activities: {
				async perform() {
					ran++;
					return 1;
				},
			},
		});
		try {
			await engine.startRun(task);
			const ctx = await ready.promise;
			expect(await engine.waitForRun(task.runId)).toEqual({ status: "completed", value: "finished" });
			await expect(ctx.step("late", "perform", null)).rejects.toThrow(/settled/);
			await expect(ctx.waitForSignal("late", [{ signal: "next", key: "1" }])).rejects.toThrow(/settled/);
			await expect(ctx.now("late")).rejects.toThrow(/settled/);
			await expect(ctx.startChild("late", { ...task, runId: "unexpected" })).rejects.toThrow(/settled/);
			expect(await engine.getRun("unexpected")).toBeUndefined();
			expect(ran).toBe(0);
		} finally {
			await engine.close();
		}
	});
	it("refuses an activity commit started after run cancellation", async () => {
		const engine = new Engine();
		const ready = Promise.withResolvers<void>(),
			result = Promise.withResolvers<unknown>();
		engine.register({
			workflows: [work],
			activities: {
				async perform(_, ctx) {
					ready.resolve();
					await new Promise<void>((resolve) =>
						ctx.signal.addEventListener("abort", () => resolve(), { once: true }),
					);
					try {
						result.resolve(await ctx.commit?.(async () => true));
					} catch (error) {
						result.resolve(error);
					}
					return 2;
				},
			},
		});
		try {
			await engine.startRun(task);
			await ready.promise;
			await engine.cancelRun("job", "user cancelled");
			expect(await result.promise).toMatchObject({ message: "user cancelled" });
		} finally {
			await engine.close();
		}
	});
	it("uses the same workflow version in repeated reads and validates new bounds", async () => {
		const engine = new Engine();
		engine.register({
			activities: {},
			workflows: [
				{
					name: "execute",
					async run(wf) {
						const initial = await wf.version?.("header", 1, 3);
						const repeated = await wf.version?.("header", 1, 4);
						await expect(wf.version?.("header", 4, 5)).rejects.toThrow(/outside supported range/);
						return [initial ?? -1, repeated ?? -1];
					},
				},
			],
		});
		try {
			await engine.startRun(task);
			expect(await engine.waitForRun("job")).toEqual({ status: "completed", value: [3, 3] });
		} finally {
			await engine.close();
		}
	});
});

it("restarts a yielded replay even if the workflow catches the interruption", async () => {
	const engine = new ReplayTestEngine();
	const entered: string[] = [];
	engine.register({
		workflows: [
			{
				name: "execute",
				async run(wf) {
					try {
						await wf.step("try", "perform", null);
					} catch {
						try {
							await wf.now("ignored");
						} catch {
							entered.push("stopped");
						}
						return "partial";
					}
					return "saved";
				},
			},
		],
		activities: {
			async perform() {
				return "output";
			},
		},
	});
	try {
		await engine.startRun(task);
		expect(await engine.waitForRun("job")).toEqual({ status: "completed", value: "saved" });
		expect(entered).toEqual(["stopped"]);
		expect(engine.journalKeys("job")).toEqual(["step:try"]);
	} finally {
		await engine.close();
	}
});
