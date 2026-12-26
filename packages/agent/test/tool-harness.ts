import type { ActivityContext, DurableEngine } from "@tome/core/engine";
import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { vi } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import {
	createRuntime,
	defineExtension,
	type ConversationStore,
	type AgentHooks,
	type ToolRegistration,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

export async function toolHarness(
	tools: readonly ToolRegistration[],
	suppliedStore?: ConversationStore,
	hooks: AgentHooks = {},
	engine?: DurableEngine,
) {
	const store = suppliedStore ?? (await openNodeSqliteStore(":memory:"));
	const models = createModels();
	const runtime = createRuntime({ models, store, extensions: [defineExtension({ name: "test", tools, hooks })] });
	const conv = await runtime.createConversation();
	const [assistant] = await store.appendEntries(conv.id, [
		{
			kind: "tome.assistant",
			model: [fauxAssistantMessage([fauxToolCall("driver", {}, { id: "outer" })], { stopReason: "toolUse" })],
		},
	]);
	const report = vi.fn<(error: unknown, detail: unknown, context: unknown) => void>();
	const { activities, close } = createAgentActivities({
		report,
		...(engine ? { engine } : {}),
		store,
		stream: runtime.stream,
		models: () => models,
		registry: runtime.registry,
	});
	return {
		store,
		report,
		conversation: conv,
		input: { conversationId: conv.id, assistantEntryId: expectPresent(assistant).id, callId: "outer", args: {} },
		conversationId: conv.id,
		activities,
		invoke(round = 0, signal = new AbortController().signal, startChild?: ActivityContext["startChild"]) {
			return activities["tool.exec"](
				{
					conversationId: conv.id,
					assistantEntryId: expectPresent(assistant).id,
					callId: "outer",
					args: {},
					...(round === 0 ? {} : { wake: { kind: "timeout" as const } }),
				},
				{
					runId: "run:test",
					stepKey: `turn:0:tool:outer:exec:${round}`,
					attempt: 1,
					signal,
					heartbeat() {},
					...(startChild ? { startChild } : {}),
				},
			);
		},
		async close() {
			await close();
			await runtime.close();
			await store.close();
		},
	};
}
