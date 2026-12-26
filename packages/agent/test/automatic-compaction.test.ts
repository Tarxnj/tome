import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it, onTestFinished } from "vitest";
import { createRuntime, defineExtension, ReplayTestEngine } from "../src/index.ts";
import { CONTEXT_COMPACTION_ID } from "../src/execution/workflow-steps.ts";

async function routed(mode: string) {
	const models = createModels();
	const configured = { provider: "base", modelId: "standard" };
	const selected = { provider: "route", modelId: "small" };
	const requests: string[] = [];
	for (const ref of [configured, selected]) {
		const provider = fauxProvider({
			provider: ref.provider,
			api: ref.provider,
			models: [{ id: ref.modelId, contextWindow: 128 }],
		});
		provider.setResponses(
			Array.from({ length: 3 }, () => (request) => {
				const summary = JSON.stringify(request.messages).includes("<conversation>");
				requests.push(ref.provider + (summary ? " summary" : " answer"));
				return mode === "overflow" && requests.length === 1
					? fauxAssistantMessage("", { stopReason: "error", errorMessage: "Context window exceeded" })
					: fauxAssistantMessage(summary ? "Saved context" : "Answer");
			}),
		);
		models.setProvider(provider.provider);
	}
	const runtime = createRuntime({
		models,
		engine: new ReplayTestEngine({ replayOnEveryStep: true }),
		ownsEngine: true,
		extensions: [defineExtension({ name: "routing", hooks: { selectModel: () => selected } })],
	});
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: {
			model: configured,
			compaction: { keepRecentTokens: 1, reserveTokens: 16, backgroundTokens: mode === "background" ? 48 : 0 },
		},
	});
	const content = "x".repeat(mode === "blocking" ? 450 : mode === "background" ? 280 : 20);
	await (
		await chat.submit({ type: "write", entry: { kind: "history", model: [{ role: "user", content, timestamp: 1 }] } })
	).wait();
	return { configured, requests, runtime, chat };
}

it.each(["blocking", "background", "overflow"])(
	"keeps the selected provider for %s compaction across replay",
	async (mode) => {
		const { configured, requests, chat, runtime } = await routed(mode);
		const child = Promise.withResolvers<string>();
		chat.subscribe((event) => {
			if (event.type === "compaction_start") child.resolve(event.runId);
		});
		await expect(chat.prompt("next")).resolves.toMatchObject({ submission: { status: "done" } });
		await runtime.engine.waitForRun(await child.promise);
		expect(requests.filter((request) => request.endsWith("summary"))).toEqual(["route summary"]);
		expect(requests.filter((request) => request.endsWith("answer"))).toHaveLength(mode === "overflow" ? 2 : 1);
		expect((await chat.agent()).model).toEqual(configured);
	},
);

it("uses the saved model for automatic compaction inputs created before routing", async () => {
	const { requests, chat, runtime } = await routed("legacy");
	await (
		await chat.submit({
			type: "write",
			entry: { kind: "history", model: [{ role: "user", content: "new", timestamp: 2 }] },
		})
	).wait();
	await runtime.engine.startRun({
		runId: "legacy",
		workflow: CONTEXT_COMPACTION_ID,
		input: { conversationId: chat.id, blocking: true, reason: "threshold" },
	});
	await expect(runtime.engine.waitForRun("legacy")).resolves.toMatchObject({
		status: "completed",
		value: { status: "compacted" },
	});
	expect(requests).toEqual(["base summary"]);
});

it("lets a reasoning model finish a summary larger than the context reserve", async () => {
	const models = createModels();
	const provider = fauxProvider({
		models: [{ id: "long", reasoning: true, contextWindow: 200_000, maxTokens: 65_536 }],
	});
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models });
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: {
			model: { provider: model.provider, modelId: model.id },
			thinkingLevel: "high",
			compaction: { keepRecentTokens: 1, reserveTokens: 4096 },
		},
	});
	const limits: (number | undefined)[] = [];
	provider.setResponses([
		fauxAssistantMessage("A decision worth remembering"),
		(_request, options) => {
			limits.push(options?.maxTokens);
			return (options?.maxTokens ?? model.maxTokens) < 15_000
				? fauxAssistantMessage("partial", { stopReason: "length" })
				: fauxAssistantMessage("Final summary");
		},
	]);
	await chat.prompt("Record our decision");
	await expect(chat.compact()).resolves.toMatchObject({ status: "completed", value: { status: "compacted" } });
	expect(limits).toEqual([undefined]);
});
