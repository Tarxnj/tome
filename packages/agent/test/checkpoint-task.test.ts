import { createModels } from "@tome/ai";
import { expect, it } from "vitest";
import {
	type CheckpointTaskDefinition,
	createRuntime,
	defineCheckpointTask,
	defineWorkflow,
	ReplayTestEngine,
} from "../src/index.ts";

it.each(["group", "individual"])("resumes a checkpoint after timers and %s child waits", async (mode) => {
	const leaf = defineWorkflow<string, string>({
		name: "leaf",
		async run(_, value) {
			return value;
		},
	});
	const task = defineCheckpointTask<string[], { phase: "wait" }, string[]>({
		name: "collect",
		onNoProgress: "fail",
		initial: () => ({ phase: "wait" }),
		phases: {
			async wait({ checkpoint, stepIndex, input, wake }) {
				if (stepIndex === 0) return { status: "sleeping", checkpoint, until: Date.now() };
				if (stepIndex === 1) {
					expect(wake).toEqual({ kind: "timeout" });
					return { status: "waiting", checkpoint, runIds: [] };
				}
				if (stepIndex === 2) {
					expect(wake).toEqual({ kind: "children", outcomes: [] });
					return { status: "waiting", checkpoint, runIds: input, policy: "any" };
				}
				if (wake?.kind !== "children") throw new Error("Missing child results");
				if (stepIndex === 3) {
					expect(wake.outcomes).toHaveLength(1);
					expect(input).toContain(wake.outcomes[0]?.runId);
					return { status: "waiting", checkpoint, runIds: input };
				}
				return { status: "completed", result: wake.outcomes.map((r) => r.runId) };
			},
		},
	});
	const collect =
		mode === "group"
			? task.workflow
			: defineWorkflow<string[], string[]>({
					name: task.workflow.name,
					run({ waitForAnyChild: _group, ...wf }, input) {
						return task.workflow.run(wf, input);
					},
				});
	const runtime = createRuntime({
		models: createModels(),
		workflows: [leaf, collect],
		activities: task.activities,
	});
	try {
		const children = await Promise.all(["one", "two"].map((value) => runtime.startWorkflow(leaf, value)));
		await Promise.all(children.map((child) => child.result()));
		const ids = children.map((child) => child.runId);
		const handle = await runtime.startWorkflow(collect, ids);
		expect(await handle.result()).toEqual({ status: "completed", value: ids });
	} finally {
		await runtime.close();
	}
});

it("rejects a resume from a child outside the checkpoint wait set", async () => {
	const task = defineCheckpointTask<null, { phase: "wait" }, string>({
		name: "review",
		initial: () => ({ phase: "wait" }),
		phases: {
			async wait({ checkpoint, wake }) {
				if (!wake) return { status: "waiting", checkpoint, runIds: ["reviewer"], policy: "any" };
				return { status: "completed", result: "approved" };
			},
		},
	});
	const workflow = defineWorkflow<null, string>({
		name: task.name,
		run(context, input) {
			return task.workflow.run(
				{
					...context,
					waitForAnyChild: async () => ({ runId: "unrelated", outcome: { status: "cancelled" } }),
				},
				input,
			);
		},
	});
	const runtime = createRuntime({ models: createModels(), workflows: [workflow], activities: task.activities });
	try {
		const run = await runtime.startWorkflow(workflow, null);
		expect(await run.result()).toMatchObject({ status: "failed", error: { message: "Invalid child selection" } });
	} finally {
		await runtime.close();
	}
});

it("reports missing phases, invalid sleeps and typed task failures", async () => {
	const taskDefinition: CheckpointTaskDefinition<string, { phase: string }, string> = {
		name: "validate",
		initial: (phase) => ({ phase }),
		phases: {
			async invalid({ checkpoint }) {
				return { status: "sleeping", checkpoint };
			},
			async fail() {
				return { status: "failed", error: "No reason code" };
			},
			async decline() {
				return { status: "failed", error: "Declined", code: "DECLINED" };
			},
		},
	};
	const task = defineCheckpointTask(taskDefinition);
	const runtime = createRuntime({ models: createModels(), workflows: [task.workflow], activities: task.activities });
	try {
		const run = async (phase: string) => (await runtime.startWorkflow(task.workflow, phase)).result();
		expect(await run("decline")).toEqual({
			status: "failed",
			error: { message: "Declined", code: "DECLINED", name: "CheckpointTaskFailedError" },
		});
		expect(await run("fail")).toEqual({
			status: "failed",
			error: { message: "No reason code", name: "CheckpointTaskFailedError" },
		});
		Object.defineProperty(taskDefinition.phases, "removed", { value: null });
		expect(await run("removed")).toMatchObject({
			status: "failed",
			error: { message: expect.stringContaining("Invalid checkpoint handler") },
		});
		expect(await run("invalid")).toMatchObject({
			status: "failed",
			error: { message: expect.stringContaining("requires until or signals") },
		});
		for (const phase of ["missing", "constructor", "toString", "__proto__"]) {
			expect(await run(phase)).toMatchObject({
				status: "failed",
				error: { message: expect.stringContaining(`no handler for phase "${phase}"`) },
			});
		}
	} finally {
		await runtime.close();
	}
});

it("runs the abort phase once when the engine only supports callback cleanup", async () => {
	const entered = Promise.withResolvers<void>();
	const cleanup: string[] = [];
	const task = defineCheckpointTask<null, { phase: "review" }, null>({
		name: "review",
		initial: () => ({ phase: "review" }),
		phases: {
			async review({ checkpoint }) {
				entered.resolve();
				return { status: "sleeping", checkpoint, signals: [{ signal: "approve", key: "x" }] };
			},
		},
		async abort({ checkpoint }) {
			cleanup.push(checkpoint.phase);
		},
	});
	const review = defineWorkflow<null, null>({
		name: task.workflow.name,
		run({ withCleanup: _cleanup, ...wf }, input) {
			return task.workflow.run(wf, input);
		},
	});
	const runtime = createRuntime({ models: createModels(), workflows: [review], activities: task.activities });
	try {
		const run = await runtime.startWorkflow(review, null);
		await entered.promise;
		await run.cancel("withdrawn");
		expect(await run.result()).toMatchObject({ status: "cancelled" });
		expect(cleanup).toEqual(["review"]);
	} finally {
		await runtime.close();
	}
}, 5000);

it("replays the original initializer and wakes a supervised checkpoint at its signal deadline", async () => {
	const definition: CheckpointTaskDefinition<null, { phase: "hold" }, string> = {
		name: "hold",
		supervision: "drain",
		signals: [{ name: "ready", parse: () => true }],
		initial: () => ({ phase: "hold" }),
		phases: {
			async hold({ checkpoint, wake }) {
				if (!wake)
					return { status: "sleeping", checkpoint, signals: [{ signal: "ready", key: "approval" }], until: 0 };
				return { status: "completed", result: wake.kind };
			},
		},
	};
	expect(() => defineCheckpointTask({ ...definition, name: " " })).toThrow("non-empty");
	const task = defineCheckpointTask(definition);
	expect(task.workflow).toMatchObject({ supervision: "drain", signals: definition.signals });
	const workflow = defineWorkflow<null, string>({
		...task.workflow,
		run(context, input) {
			return task.workflow.run({ ...context, version: async () => 1 }, input);
		},
	});
	const runtime = createRuntime({ models: createModels(), workflows: [workflow], activities: task.activities });
	try {
		const run = await runtime.startWorkflow(workflow, null);
		expect(await run.result()).toEqual({ status: "completed", value: "timeout" });
	} finally {
		await runtime.close();
	}
});

it.each(["external", "intentional-repeat", undefined] as const)(
	"keeps phase identities across replay with progress %s",
	async (progress) => {
		const engine = new ReplayTestEngine();
		const calls: number[] = [];
		const task = defineCheckpointTask<null, { phase: "work" }, string>({
			name: "batch",
			initial: () => ({ phase: "work" }),
			phases: {
				async work({ checkpoint, stepIndex }) {
					calls.push(stepIndex);
					if (stepIndex === 5) return { status: "completed", result: "done" };
					return { status: "running", checkpoint, ...(progress && { progress }) };
				},
			},
		});
		try {
			engine.register({ workflows: [task.workflow], activities: task.activities });
			engine.injectCrashAfterActivityOnce("order", "phase:4:work");
			await engine.startRun({ workflow: task.name, runId: "order", input: null });
			expect(await engine.waitForRun("order")).toEqual({ status: "completed", value: "done" });
			expect(calls).toEqual([0, 1, 2, 3, 4, 4, 5]);
			expect(engine.journalKeys("order")).toEqual([
				"version:checkpoint-task.initial",
				"step:initial",
				"step:phase:0:work",
				"step:phase:1:work",
				"step:phase:2:work",
				"step:phase:3:work",
				"step:phase:4:work",
				"step:phase:5:work",
			]);
		} finally {
			await engine.close();
		}
	},
);
