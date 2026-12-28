import { createModels, fauxProvider, Type } from "@tome/ai";
import type { CreateActivityHostOptions } from "../src/runtime/activity-host.ts";
import { vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { createAgentActivities } from "../src/activities/index.ts";
import { type AgentHooks, createRuntime, defineExtension, defineTool, MemoryConversationStore } from "../src/index.ts";

export async function turnWorker(
	hooks: AgentHooks = {},
	options: Pick<CreateActivityHostOptions, "engine" | "env" | "settings"> = {},
) {
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const store = new MemoryConversationStore();
	const tool = defineTool({
		name: "search",
		description: "Look up a record",
		parameters: Type.Object({}),
		execute: async () => ({ output: [] }),
	});
	const runtime = createRuntime({
		store,
		models,
		extensions: [defineExtension({ name: "records", tools: [tool], hooks })],
	});
	const chat = await runtime.createConversation({
		agent: {
			maxTurns: 3,
			compaction: { backgroundTokens: 150000, keepRecentTokens: 1 },
			model: { provider: model.provider, modelId: model.id },
		},
	});
	const [entry] = await store.appendEntries(chat.id, [
		{ kind: "tome.user", model: [{ role: "user", content: "continue", timestamp: 0 }] },
	]);
	const report = vi.fn<NonNullable<CreateActivityHostOptions["report"]>>();
	const { host, activities, close } = createAgentActivities({
		store,
		stream: runtime.stream,
		models: () => models,
		registry: runtime.registry,
		settings: () => ({ progress: { partialIntervalMs: 1 } }),
		...options,
		report,
	});
	const handle = { provider: model.provider, modelId: model.id, api: model.api, id: "response", data: { cursor: 4 } };
	const input = {
		conversationId: chat.id,
		cutoffEntryId: expectPresent(entry).id,
		modelProvider: model.provider,
		modelId: model.id,
		attempt: 1,
		handle,
	};
	const context = {
		runId: "pending",
		stepKey: "poll",
		signal: new AbortController().signal,
		attempt: 1,
		heartbeat() {},
	};
	return {
		chat,
		host,
		stream: runtime.stream,
		provider,
		models,
		store,
		report,
		activities,
		context,
		input,
		async [Symbol.asyncDispose]() {
			await close();
			await runtime.close();
			await store.close();
		},
	};
}
