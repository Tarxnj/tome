import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { assert, describe, expect, it, vi } from "vitest";
import { createRuntime, InProcessEngine, defineCheckpointTask, defineWorkflow } from "../src/index.ts";

describe("AgentRuntime schedules and checkpoint tasks", () => {
	it("creates, triggers, pauses, resumes, updates, and deletes schedules through AgentRuntime", async () => {
		const runs: string[] = [];
		const wf = defineWorkflow<{ tag: string }, string>({
			name: "runtime.scheduledJob",
			async run(wfCtx, input) {
				return (await wfCtx.step("record", "recordTag", `${input.tag}:${wfCtx.runId}`)) as string;
			},
		});
		const runtime = createRuntime({
			models: createModels(),
			workflows: [wf],
			activities: {
				recordTag: async (val: string) => {
					runs.push(val);
					return val;
				},
			},
		});
		try {
			const created = await runtime.createSchedule({
				scheduleId: "fast-interval",
				spec: { kind: "interval", everyMs: 30 },
				workflow: "runtime.scheduledJob",
				input: { tag: "tick" },
				maxRuns: 2,
			});
			expect(created.scheduleId).toBe("fast-interval");
			expect(created.paused).toBe(false);

			await expect.poll(() => runs.length, { timeout: 3_000 }).toBe(2);
			const finished = await runtime.getSchedule("fast-interval");
			expect(finished?.runCount).toBe(2);
			expect(finished?.paused).toBe(true);

			const manualSchedule = await runtime.createSchedule({
				scheduleId: "manual-cron",
				spec: { kind: "cron", expression: "0 0 1 1 *" },
				workflow: "runtime.scheduledJob",
				input: { tag: "manual" },
				paused: true,
			});
			expect(manualSchedule.paused).toBe(true);
			const updated = await runtime.updateSchedule("manual-cron", { input: { tag: "revised" } });
			expect(updated?.input).toEqual({ tag: "revised" });
			const triggered = await runtime.triggerSchedule("manual-cron");
			expect(triggered.action).toBe("started");
			expect(triggered.runId).toBeDefined();
			const out = await runtime.workflow<string>(expectPresent(triggered.runId)).result();
			expect(out).toEqual({ status: "completed", value: `revised:${triggered.runId}` });
			expect(runs.length).toBe(3);

			expect(await runtime.resumeSchedule("manual-cron")).toBe(true);
			expect((await runtime.listSchedules({ workflow: "runtime.scheduledJob" })).length).toBe(2);
			expect(await runtime.pauseSchedule("manual-cron")).toBe(true);
			expect(await runtime.deleteSchedule("manual-cron")).toBe(true);
			expect(await runtime.getSchedule("manual-cron")).toBeUndefined();
		} finally {
			await runtime.close();
		}
	});

	it("runs defineCheckpointTask workflows directly through AgentRuntime", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		scripted.setResponses([fauxAssistantMessage("ok")]);

		const task = defineCheckpointTask<
			{ name: string },
			{ phase: "step1" } | { phase: "step2"; greeting: string },
			string
		>({
			name: "runtime.greetTask",
			initial: () => ({ phase: "step1" }),
			phases: {
				async step1({ input }) {
					return { status: "running", checkpoint: { phase: "step2", greeting: `Hello, ${input.name}!` } };
				},
				async step2({ checkpoint }) {
					return { status: "completed", result: checkpoint.greeting };
				},
			},
		});

		const runtime = createRuntime({
			models,
			workflows: [task.workflow],
			activities: task.activities,
		});
		try {
			const handle = await runtime.startWorkflow(task.workflow, { name: "tome" });
			expect(await handle.result()).toEqual({ status: "completed", value: "Hello, tome!" });
		} finally {
			await runtime.close();
		}
	});
});

it("enforces overlap, replacement, missed deadlines and run caps for in-process schedules", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	vi.setSystemTime(1000);
	const engine = new InProcessEngine();
	try {
		engine.register({
			workflows: [
				{
					name: "report",
					async run(wf) {
						await wf.waitForSignal("wait", [{ signal: "ack", key: "review" }]);
						return true;
					},
				},
			],
			activities: {},
		});
		const id = "daily";
		const schedule = {
			scheduleId: id,
			spec: { kind: "interval", everyMs: 100 },
			workflow: "report",
			input: null,
			maxRuns: 3,
			overlap: "skip",
			misfire: "skip",
		} as const;
		const invalid: Record<string, unknown>[] = [
			{ overlap: "invalid" },
			{ misfire: "invalid" },
			{ maxRuns: 0 },
			{ workflow: " " },
		];
		for (const patch of invalid)
			await expect(engine.createSchedule({ ...schedule, ...patch })).rejects.toThrow(RangeError);
		const original = await engine.createSchedule(schedule);
		for (const patch of invalid) await expect(engine.updateSchedule(id, patch)).rejects.toThrow(RangeError);
		expect(await engine.getSchedule(id)).toEqual(original);
		vi.setSystemTime(1400);
		await vi.advanceTimersByTimeAsync(100);
		expect(await engine.getSchedule(id)).toMatchObject({ nextRunAt: 1600, runCount: 0 });
		await vi.advanceTimersByTimeAsync(100);
		const first = await engine.getSchedule(id);
		expect(first).toMatchObject({ lastRunAt: 1600, runCount: 1 });
		expect((await engine.triggerSchedule(id)).action).toBe("skipped_overlap");
		await vi.advanceTimersByTimeAsync(100);
		expect(await engine.getSchedule(id)).toMatchObject({ lastRunAt: 1600, runCount: 1 });
		await engine.updateSchedule(id, { overlap: "cancel_previous" });
		await vi.advanceTimersByTimeAsync(100);
		assert(first?.lastRunId);
		expect(await engine.waitForRun(first.lastRunId)).toMatchObject({ status: "cancelled" });
		const second = await engine.getSchedule(id);
		expect(second?.runCount).toBe(2);
		expect((await engine.triggerSchedule(id)).action).toBe("started");
		assert(second?.lastRunId);
		expect(await engine.waitForRun(second.lastRunId)).toMatchObject({ status: "cancelled" });
		expect((await engine.triggerSchedule(id)).action).toBe("completed_cap");
		expect(await engine.getSchedule(id)).toMatchObject({ paused: true, runCount: 3 });
	} finally {
		await engine.close();
		vi.useRealTimers();
	}
}, 5000);
