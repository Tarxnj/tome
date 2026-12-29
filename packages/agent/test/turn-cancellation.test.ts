import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, ToolResultEntry } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

it.each(["memory", "sqlite"])(
	"keeps a cancelled %s turn answerable when an afterResponse hook finishes late",
	async (backend) => {
		const models = createModels();
		const provider = fauxProvider();
		const model = provider.getModel();
		provider.setResponses([fauxAssistantMessage("late answer"), fauxAssistantMessage("new answer")]);
		models.setProvider(provider.provider);
		const started = Promise.withResolvers<void>();
		const runtime = createRuntime({
			models,
			...(backend === "sqlite" ? { store: await openNodeSqliteStore(":memory:"), ownsStore: true } : {}),
			settings: { progress: { persist: false } },
			extensions: [
				defineExtension({
					name: "delayed",
					hooks: {
						async afterResponse(_, api) {
							if (provider.state.callCount !== 1) return;
							started.resolve();
							await new Promise<void>((resolve) =>
								api.signal.addEventListener("abort", () => resolve(), { once: true }),
							);
						},
					},
				}),
			],
		});
		try {
			const chat = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const pending = await chat.submit({ type: "input", content: "answer me" });
			await started.promise;
			await chat.abort();
			expect((await pending.wait()).settlement).toMatchObject({ status: "unanswered", reason: "aborted" });
			expect((await chat.context()).messages.map((m) => m.role)).toEqual(["user"]);
			expect((await chat.usage()).models).toEqual({});
			const retry = await chat.submit({ type: "continue" });
			expect((await retry.wait()).status).toBe("done");
			expect(provider.state.callCount).toBe(2);
			expect(JSON.stringify((await chat.context()).messages)).toContain("new answer");
		} finally {
			await runtime.close();
		}
	},
);

it("never starts the tool callback when cancellation arrives during environment setup", async () => {
	const models = createModels();
	const provider = fauxProvider();
	const model = provider.getModel();
	models.setProvider(provider.provider);
	provider.setResponses([fauxAssistantMessage([fauxToolCall("write", {})], { stopReason: "toolUse" })]);
	const preparing = Promise.withResolvers<void>();
	const writes: string[] = [];
	const tool = defineTool({
		name: "write",
		description: "Save a note",
		parameters: Type.Object({}),
		async execute() {
			writes.push("saved");
			return {};
		},
	});
	let opening = false;
	const runtime = createRuntime({
		models,
		extensions: [defineExtension({ name: "notes", tools: [tool] })],
		async env(_, context) {
			if (!opening) return;
			opening = false;
			preparing.resolve();
			await new Promise<void>((resolve) =>
				context.abortSignal?.addEventListener("abort", () => resolve(), { once: true }),
			);
			return undefined;
		},
	});
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		chat.subscribe((event) => {
			if (event.type === "tool_start") opening = true;
		});
		const pending = await chat.submit({ type: "input", content: "Write" });
		await preparing.promise;
		await chat.abort();
		expect((await pending.wait()).settlement).toMatchObject({ status: "unanswered", reason: "aborted" });
		expect(writes).toEqual([]);
	} finally {
		await runtime.close();
	}
});

it.each(["direct", "nested"])("cancels a %s tool with its last checkpoint during a wake", async (mode) => {
	const models = createModels();
	const provider = fauxProvider();
	const model = provider.getModel();
	models.setProvider(provider.provider);
	const entered = Promise.withResolvers<void>();
	const cleanups: unknown[] = [];
	const lateWrites: Array<() => Promise<void>> = [];
	const worker = defineTool({
		name: "worker",
		description: "Wait for a local job",
		parameters: Type.Object({}),
		async execute(_, api) {
			if (!api.wake) return { kind: "sleep", until: 1, checkpoint: { job: "ready" } };
			api.output("Updating");
			entered.resolve();
			await new Promise<void>((_, reject) =>
				api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true }),
			);
			return {};
		},
		async cancel(_, api) {
			await api.putState("job", "cancelled");
			lateWrites.push(() => api.putState("job", "reopened"));
			cleanups.push(api.checkpoint);
		},
	});
	const driver = defineTool({
		name: "driver",
		description: "Manage work",
		parameters: Type.Object({}),
		async execute(_, api, context) {
			await api.executeTool("worker", {}, context);
			return {};
		},
	});
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall(mode === "direct" ? "worker" : "driver", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Next reply"),
	]);
	const runtime = createRuntime({ models, extensions: [defineExtension({ name: "jobs", tools: [worker, driver] })] });
	try {
		const chat = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const pending = await chat.submit({ type: "input", content: "Start" });
		await entered.promise;
		const kept = await chat.submit({ type: "input", content: "Next", onAbort: "keep" });
		await chat.abort();
		expect((await pending.wait()).settlement).toMatchObject({ status: "unanswered", reason: "aborted" });
		expect(cleanups).toEqual([{ job: "ready" }]);
		for (const write of lateWrites) await expect(write()).rejects.toThrow(/settled/);
		expect(await chat.getState("job")).toBe("cancelled");
		expect(await chat.liveProgress()).toEqual([]);
		const results = (await chat.entries()).items.filter(ToolResultEntry.is);
		expect(results).toHaveLength(1);
		expect(results[0]?.data?.diagnostics).toMatchObject([
			{ code: "aborted", message: expect.stringContaining("Verify the outcome before retrying") },
		]);
		if (mode === "direct") expect(results[0]?.model).toMatchObject([{ details: { partialOutput: "Updating" } }]);
		expect((await kept.status()).status).toBe("queued");
		await chat.submit({ type: "continue" });
		expect((await kept.wait()).status).toBe("done");
	} finally {
		await runtime.close();
	}
});
