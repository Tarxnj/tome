import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, type NestedToolExecutionResult } from "../src/index.ts";

it.each([
	{ toolExecution: "parallel", executionMode: "sequential" },
	{ toolExecution: "sequential", executionMode: "parallel" },
] as const)(
	"keeps the model batch in order while independent nested calls resume ($toolExecution agent, $executionMode tool)",
	async ({ toolExecution, executionMode }) => {
		const notes: string[] = [];
		const record = defineTool({
			name: "record",
			description: "Record one stage",
			parameters: Type.Object({ stage: Type.String() }),
			executionMode: "parallel",
			async execute({ stage }) {
				notes.push(stage);
				return {};
			},
		});
		const started: string[] = [];
		const ready = Promise.withResolvers<void>();
		const stage = defineTool({
			name: "stage",
			description: "Record stages around a pause",
			parameters: Type.Object({ job: Type.String() }),
			executionMode: "sequential",
			callers: ["tools"],
			replay: "safe",
			async execute({ job }, api, ctx) {
				if (!api.wake) {
					started.push(job);
					await ready.promise;
				}
				await api.executeTool("record", { stage: job }, ctx, { key: "setup" });
				await api.executeTool("record", { stage: job + (api.wake ? ".after" : ".before") }, ctx);
				return api.wake ? {} : { kind: "sleep", until: 1 };
			},
		});
		let outcomes: NestedToolExecutionResult[] = [];
		const driver = defineTool({
			name: "driver",
			description: "Start independent jobs",
			executionMode,
			parameters: Type.Object({}),
			async execute(_, api, ctx) {
				outcomes = await Promise.all(
					["left", "right"].map((job) => api.executeTool("stage", { job }, ctx, { key: job })),
				);
				return {};
			},
		});

		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("driver", {}), fauxToolCall("record", { stage: "done" })]),
			fauxAssistantMessage("done"),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "jobs", tools: [driver, stage, record] })],
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution },
			});
			const pending = await conv.submit({ type: "input", content: "Go" });
			await expect.poll(() => started.toSorted()).toEqual(["left", "right"]);
			expect(notes).toEqual([]);
			ready.resolve();
			expect((await pending.wait()).status).toBe("done");
			expect(outcomes).toMatchObject([
				{ callId: "left", isError: false },
				{ callId: "right", isError: false },
			]);
			expect(notes.pop()).toBe("done");
			expect(notes.sort()).toEqual(["left", "left.after", "left.before", "right", "right.after", "right.before"]);
		} finally {
			ready.resolve();
			await runtime.close();
		}
	},
);
