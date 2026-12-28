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

const report = {
	scheduleId: "batch",
	spec: { kind: "interval", everyMs: 100 },
	workflow: "report",
	input: null,
} as const;

it("reserves the final run for one concurrent trigger", async () => {
	const engine = new InProcessEngine();
	const job = vi.fn(async () => null);
	try {
		engine.register({ activities: {}, workflows: [{ name: "report", run: job }] });
		await engine.createSchedule({ ...report, paused: true, maxRuns: 1 });
		const actions = await Promise.all([engine.triggerSchedule("batch"), engine.triggerSchedule("batch")]);
		expect(actions.map((r) => r.action)).toEqual(["started", "completed_cap"]);
		expect(job).toHaveBeenCalledTimes(1);
	} finally {
		await engine.close();
	}
});

it("retains a pause and updated inputs while a trigger is being admitted", async () => {
	const engine = new InProcessEngine();
	try {
		engine.register({ activities: {}, workflows: [{ name: "report", run: async () => null }] });
		await engine.createSchedule({ ...report, spec: { kind: "interval", everyMs: 60000 } });
		const starting = engine.triggerSchedule("batch");
		const update = engine.updateSchedule("batch", { input: "next" });
		const pause = engine.pauseSchedule("batch");
		await Promise.all([starting, update, pause]);
		expect(await engine.getSchedule("batch")).toMatchObject({ paused: true, input: "next", runCount: 1 });
	} finally {
		await engine.close();
	}
});

it("retries at the next tick when the workflow is late or admission fails", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	vi.setSystemTime(1000);
	const failed = new Error("not ready");
	const handler = vi.fn();
	const engine = new InProcessEngine({
		onError: handler,
		terminalParticipants: [
			{
				beforeStart: vi.fn().mockRejectedValueOnce(failed),
				beforeTerminal: () => {},
			},
		],
	});
	const job = vi.fn(async () => null);
	try {
		await engine.createSchedule({ ...report, maxRuns: 1 });
		await vi.advanceTimersByTimeAsync(100);
		expect(await engine.getSchedule("batch")).toMatchObject({ nextRunAt: 1200, runCount: 0 });
		engine.register({ activities: {}, workflows: [{ name: "report", run: job }] });
		await vi.advanceTimersByTimeAsync(100);
		expect(handler).toHaveBeenCalledWith(failed);
		expect(await engine.getSchedule("batch")).toMatchObject({ nextRunAt: 1300, runCount: 0 });
		await vi.advanceTimersByTimeAsync(100);
		expect(await engine.getSchedule("batch")).toMatchObject({ runCount: 1, paused: true });
		expect(job).toHaveBeenCalledTimes(1);
	} finally {
		await engine.close();
		vi.useRealTimers();
	}
});

it("reports a superseded schedule that could not be cancelled", async () => {
	const problem = new Error("cancellation failed");
	const handler = vi.fn();
	const engine = new InProcessEngine({ onError: handler });
	try {
		engine.register({
			workflows: [{ name: "report", run: (wf) => wf.waitForSignal("wait", [{ signal: "ack", key: "k" }]) }],
			activities: {},
		});
		await engine.createSchedule({ ...report, paused: true, overlap: "cancel_previous" });
		await engine.triggerSchedule("batch");
		vi.spyOn(engine, "cancelRun").mockRejectedValueOnce(problem);
		await engine.triggerSchedule("batch");
		expect(handler).toHaveBeenCalledWith(problem);
	} finally {
		await engine.close();
	}
});

it.each(["delete", "close"])("does not revive a queued manual trigger on %s", async (action) => {
	const ready = Promise.withResolvers<void>(),
		resume = Promise.withResolvers<void>();
	const engine = new InProcessEngine({
		terminalParticipants: [
			{
				async beforeStart() {
					ready.resolve();
					await resume.promise;
				},
				beforeTerminal() {},
			},
		],
	});
	try {
		engine.register({ activities: {}, workflows: [{ name: "report", run: async () => true }] });
		await engine.createSchedule({ ...report, paused: true });
		const first = engine.triggerSchedule("batch");
		await ready.promise;
		const waiting = engine.triggerSchedule("batch");
		if (action === "delete") await engine.deleteSchedule("batch");
		else await engine.close();
		resume.resolve();
		if (action === "delete") expect((await first).action).toBe("started");
		else await expect(first).rejects.toThrow(/closed/);
		await expect(waiting).rejects.toThrow(action === "delete" ? /Unknown schedule/ : /closed/);
	} finally {
		resume.resolve();
		await engine.close();
	}
});

it("drops a clock tick waiting on admission if the operator pauses the schedule", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "Date", "clearTimeout"] });
	vi.setSystemTime(200);
	const ready = Promise.withResolvers<void>(),
		resume = Promise.withResolvers<void>();
	const job = vi.fn(async () => true);
	const engine = new InProcessEngine({
		terminalParticipants: [
			{
				async beforeStart() {
					ready.resolve();
					await resume.promise;
				},
				beforeTerminal() {},
			},
		],
	});
	try {
		engine.register({ workflows: [{ name: "report", run: job }], activities: {} });
		await engine.createSchedule({ ...report, overlap: "allow" });
		const start = engine.triggerSchedule("batch");
		await ready.promise;
		await vi.advanceTimersByTimeAsync(100);
		expect(await engine.pauseSchedule("batch")).toBe(true);
		resume.resolve();
		await start;
		await vi.advanceTimersByTimeAsync(300);
		expect(job).toHaveBeenCalledTimes(1);
		expect(await engine.getSchedule("batch")).toMatchObject({ paused: true, runCount: 1 });
	} finally {
		resume.resolve();
		await engine.close();
		vi.useRealTimers();
	}
});

it("honors concurrent overlap and refuses to resume an exhausted schedule", async () => {
	const engine = new InProcessEngine({ now: () => 1 });
	try {
		engine.register({
			workflows: [
				{
					name: "report",
					async run(ctx) {
						return (await ctx.waitForSignal("wait", [{ signal: "wait", key: "a" }])).kind;
					},
				},
			],
			activities: {},
		});
		for (const id of ["z", "a", "batch"])
			await engine.createSchedule({ ...report, paused: true, scheduleId: id, maxRuns: 2, overlap: "allow" });
		expect((await engine.listSchedules()).map((s) => s.scheduleId)).toEqual(["a", "batch", "z"]);
		expect(await engine.resumeSchedule("a")).toBe(true);
		for (let i = 0; i < 2; i++) expect((await engine.triggerSchedule("batch")).action).toBe("started");
		expect(await engine.resumeSchedule("batch")).toBe(false);
		expect(await engine.getSchedule("batch")).toMatchObject({ paused: true, runCount: 2 });
	} finally {
		await engine.close();
	}
});
