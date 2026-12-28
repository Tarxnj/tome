import { expect, it, vi } from "vitest";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/spine/context";
import {
	createRuntime,
	defineAgent,
	SubagentContextState,
	TaskGraphContextState,
	type ConversationId,
} from "../src/index.ts";
import { advanceTaskGraph } from "../src/subagents/task-graph.ts";

function setup() {
	const models = createModels(),
		provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models });
	const agent = { model: { provider: model.provider, modelId: model.id } };
	return { runtime, provider, agent };
}

it.each(["park", "resume"])("stops parked work if saving its %s checkpoint fails", async (when) => {
	const { runtime, provider, agent } = setup();
	const finish = Promise.withResolvers<void>();
	provider.setResponses([
		async (_, options) => {
			options?.signal?.addEventListener("abort", () => finish.resolve(), { once: true });
			await finish.promise;
			return fauxAssistantMessage("done");
		},
	]);
	try {
		const parent = await runtime.createConversation({ agent });
		const parked = new Map<string, ConversationId>();
		const tasks = [{ id: "research", input: "Start" }];
		const options = { parentConversation: parent, id: "job", idempotencyKeyPrefix: "journal" };
		if (when === "resume") {
			await advanceTaskGraph(runtime, tasks, options, parked);
			expect(parked.size).toBe(1);
			parked.clear();
		}
		const failure = new Error("Checkpoint unavailable");
		const update = parent.updateState;
		parent.updateState = async (key, write, ctx) => {
			if (key.namespace === TaskGraphContextState.namespace && parked.size) throw failure;
			return update(key, write, ctx);
		};
		await expect(advanceTaskGraph(runtime, tasks, options, parked)).rejects.toBe(failure);
		const [child] = await parent.subagents();
		expect(child?.status).toBe("cancelled");
	} finally {
		finish.resolve();
		await runtime.close();
	}
});

it("keeps the submitted parent while a graph is being started", async () => {
	const { runtime, provider, agent } = setup();
	provider.setResponses([fauxAssistantMessage("ok")]);
	try {
		const parent = await runtime.createConversation({ agent });
		const extra = await runtime.createConversation({ agent });
		const options = { id: "test", parentConversation: parent };
		const result = runtime.runTaskGraph([{ id: "A", input: "Inspect" }], options);
		options.parentConversation = extra;
		expect((await result).status).toBe("completed");
		expect(await extra.subagents()).toEqual([]);
		expect(await parent.subagents()).toHaveLength(1);
	} finally {
		await runtime.close();
	}
});

it("uses the submitted agent and supplies a readable dependency when the child produced no text", async () => {
	const { runtime, provider, agent } = setup();
	const blueprint = defineAgent({ name: "reader", ...agent });
	provider.setResponses([
		fauxAssistantMessage([]),
		async (input) => {
			expect(JSON.stringify(input)).toContain("(no text output)");
			return fauxAssistantMessage("reviewed");
		},
	]);
	try {
		const graph = await runtime.runTaskGraph([
			{ id: "notes", input: "read", role: "review", agent: blueprint },
			{ id: "review", input: "review", agent, dependsOn: ["notes"] },
		]);
		expect(graph.nodes.notes).toMatchObject({ role: "review", status: "completed", answerText: "" });
		expect(graph.nodes.review?.answerText).toBe("reviewed");
	} finally {
		await runtime.close();
	}
});

it("continues from a saved failure without an error string and a child awaiting its run ID", async () => {
	const { runtime, provider, agent } = setup();
	try {
		const parent = await runtime.createConversation({ agent });
		const old = await runtime.createConversation({ agent });
		const queued = await runtime.createConversation({ agent });
		await parent.writeState(SubagentContextState, {
			depth: 0,
			children: [
				{ id: "job:first", status: "failed", depth: 1, createdAt: 1, conversationId: old.id },
				{
					id: "job:next",
					status: "running",
					depth: 1,
					createdAt: 2,
					conversationId: queued.id,
					admissionPending: true,
				},
			],
		});
		provider.setResponses([
			async (input) => {
				expect(JSON.stringify(input)).toContain("[failed] No output");
				return fauxAssistantMessage("reviewed");
			},
		]);
		const parked = new Map<string, ConversationId>();
		const tasks = [
			{ id: "first", input: "No restart" },
			{ id: "next", input: "Summarize", dependsOn: ["first"] },
		];
		await advanceTaskGraph(
			runtime,
			tasks,
			{ id: "job", failurePolicy: "continue", parentConversation: parent },
			parked,
		);
		expect(parked.size).toBe(1);
		for (const id of parked.keys()) await runtime.engine.waitForRun(id);
		expect(await parent.subagents()).toContainEqual(
			expect.objectContaining({ id: "job:next", answerText: "reviewed" }),
		);
	} finally {
		await runtime.close();
	}
});

it("shares cleanup when cancellation and a failed save reach the graph together", async () => {
	const { runtime, agent } = setup();
	const controller = new AbortController();
	try {
		const parent = await runtime.createConversation({ agent });
		const error = new Error("no checkpoint");
		vi.spyOn(parent, "updateState").mockImplementationOnce(async () => {
			controller.abort();
			throw error;
		});
		await expect(
			parent.runTaskGraph([{ id: "task", input: "start" }], {
				context: withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
			}),
		).rejects.toBe(error);
		expect(await parent.subagents()).toEqual([]);
	} finally {
		await runtime.close();
	}
});

it("records missing model responses without fabricating an answer", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const result = await runtime.runTaskGraph([{ id: "first", input: "try" }]);
		expect(result.nodes.first).toMatchObject({ status: "failed", error: expect.any(String) });
		expect(result.nodes.first).not.toHaveProperty("answer");
	} finally {
		await runtime.close();
	}
});

it("honors cancellation while recovering a graph, before launching any new child", async () => {
	const { runtime, agent } = setup();
	try {
		const parent = await runtime.createConversation({ agent });
		const stop = new AbortController();
		const resuming = advanceTaskGraph(
			runtime,
			[{ id: "pending", input: "inspect" }],
			{
				id: "project",
				parentConversation: parent,
				context: withAbortSignal(stop.signal, BACKGROUND_CONTEXT),
			},
			new Map(),
		);
		stop.abort();
		await expect(resuming).resolves.toMatchObject({
			status: "cancelled",
			nodes: { pending: { status: "cancelled" } },
		});
		expect(await parent.subagents()).toEqual([]);
	} finally {
		await runtime.close();
	}
});
