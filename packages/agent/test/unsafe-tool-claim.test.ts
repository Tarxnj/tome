import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import { AssistantEntry, createRuntime, defineExtension, defineTool, MemoryConversationStore } from "../src/index.ts";

it("prevents two concurrent workers from executing the same unsafe tool twice", async () => {
	const store = new MemoryConversationStore();
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();

	let execCount = 0;
	const unsafeTool = defineTool({
		name: "charge_card",
		description: "Non-idempotent charge",
		parameters: Type.Object({ amount: Type.Number() }),
		replay: "unsafe",
		async execute() {
			execCount++;
			await new Promise((r) => setTimeout(r, 40));
			return { output: [{ type: "text", text: "charged" }] };
		},
	});

	const runtime = createRuntime({
		models,
		store,
		extensions: [defineExtension({ name: "pay", tools: [unsafeTool] })],
	});
	try {
		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const tc = fauxToolCall("charge_card", { amount: 50 });
		const [assistantEntry] = await store.appendEntries(conv.id, [
			{ kind: AssistantEntry.kind, model: [fauxAssistantMessage([tc])] },
		]);
		const { activities, close } = createAgentActivities({
			store,
			stream: runtime.stream,
			models: () => models,
			registry: runtime.registry,
		});
		try {
			const input = {
				conversationId: conv.id,
				assistantEntryId: expectPresent(assistantEntry).id,
				callId: tc.id,
				args: { amount: 50 },
			};
			await Promise.all([
				activities["tool.exec"](input, {
					runId: "r-race",
					stepKey: "turn:0:tool:c1:exec:0",
					attempt: 1,
					signal: new AbortController().signal,
				}),
				activities["tool.exec"](input, {
					runId: "r-race",
					stepKey: "turn:0:tool:c1:exec:0",
					attempt: 2,
					signal: new AbortController().signal,
				}),
			]);
			expect(execCount).toBe(1);
		} finally {
			await close();
		}
	} finally {
		await runtime.close();
	}
});
