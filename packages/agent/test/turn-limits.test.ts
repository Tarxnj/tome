import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { expect, it, onTestFinished, vi } from "vitest";
import { AssistantEntry, createRuntime, defineExtension, defineTool, ToolResultEntry } from "../src/index.ts";

async function fixture(maxTurns?: number, deferred = false) {
	const provider = fauxProvider({ deferred: { pollAfterMs: 0 } });
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const execute = vi.fn(async () => ({ output: [] }));
	const tool = defineTool({
		name: "record",
		description: "Record an item",
		parameters: Type.Object({ item: Type.String() }),
		execute,
	});
	const onYield = vi.fn();
	const afterTools = vi.fn();
	const runtime = createRuntime({
		models,
		settings: { stream: { deferred } },
		extensions: [defineExtension({ name: "records", tools: [tool], hooks: { onYield, afterTools } })],
	});
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: {
			model: { provider: model.provider, modelId: model.id },
			...(maxTurns === undefined ? {} : { maxTurns }),
		},
	});
	return { chat, provider, execute, onYield, afterTools };
}

it.each([false, true])(
	"fails a tool response at the output limit without executing any calls (deferred=%s)",
	async (deferred) => {
		const { chat, provider, execute, onYield } = await fixture(undefined, deferred);
		const partial = fauxAssistantMessage(
			[fauxText("Working"), fauxToolCall("record", { item: "one" }), fauxToolCall("record", { item: "tw" })],
			{ stopReason: "length" },
		);
		provider.setResponses([{ ...partial, rawStopReason: "max_tokens" }, fauxAssistantMessage("Recovered")]);
		const result = await chat.prompt("Record two items");
		expect(result.submission.settlement).toMatchObject({
			status: "unanswered",
			reason: "failed",
			error: expect.stringMatching(/output limit/i),
		});
		expect(result.answer).toBeUndefined();
		expect(execute).not.toHaveBeenCalled();
		expect(onYield).not.toHaveBeenCalled();
		expect(provider.state.callCount).toBe(1);
		expect(provider.state.deferredFetchCount).toBe(deferred ? 1 : 0);
		const entries = (await chat.entries()).items;
		expect(entries.filter(ToolResultEntry.is)).toHaveLength(0);
		expect(entries.filter(AssistantEntry.is)).toMatchObject([
			{ model: [{ stopReason: "error", rawStopReason: "max_tokens", content: [fauxText("Working")] }] },
		]);
		expect(result.messages.filter((m) => m.role !== "system")).toMatchObject([{ role: "user" }]);
		const retry = await chat.submit({ type: "continue" });
		expect((await retry.wait()).status).toBe("done");
		expect(provider.state.callCount).toBe(2);
		expect(execute).not.toHaveBeenCalled();
	},
);

it("keeps a text answer that reaches the output limit", async () => {
	const { chat, provider, onYield } = await fixture();
	provider.setResponses([fauxAssistantMessage("Partial text", { stopReason: "length" })]);
	const result = await chat.prompt("Tell a story");
	expect(result.submission.status).toBe("done");
	expect(result.answer).toMatchObject({ stopReason: "length", content: [fauxText("Partial text")] });
	expect(onYield).toHaveBeenCalledTimes(1);
	const retry = await chat.submit({ type: "continue" });
	expect((await retry.wait()).settlement).toMatchObject({ reason: "nothing_to_answer" });
	expect(provider.state.callCount).toBe(1);
});

it.each([2, null])("applies a turn limit changed from one to %s while a tool runs", async (maxTurns) => {
	const { chat, provider, execute } = await fixture(1);
	execute.mockImplementationOnce(async () => {
		await chat.configure({ maxTurns });
		return { output: [] };
	});
	provider.setResponses([
		fauxAssistantMessage(fauxToolCall("record", { item: "one" }), { stopReason: "toolUse" }),
		fauxAssistantMessage("Recorded"),
	]);
	const result = await chat.prompt("Record one item");
	expect(result.submission.settlement.status).toBe("done");
	expect(result.answer?.content).toEqual([fauxText("Recorded")]);
	expect(provider.state.callCount).toBe(2);
	expect(execute).toHaveBeenCalledTimes(1);
});

it("leaves steering queued if the turn limit is lowered during afterTools", async () => {
	const { chat, provider, afterTools } = await fixture(3);
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	afterTools.mockImplementationOnce(() => {
		started.resolve();
		return finish.promise;
	});
	provider.setResponses([
		fauxAssistantMessage(fauxToolCall("record", { item: "one" }), { stopReason: "toolUse" }),
		fauxAssistantMessage("Resumed"),
	]);
	const request = await chat.submit({ type: "input", content: "Record one item" });
	await started.promise;
	const steer = await chat.steer("Next item");
	await chat.configure({ maxTurns: 1 });
	finish.resolve();
	expect((await request.wait()).settlement).toMatchObject({ status: "unanswered", reason: "turn_limit" });
	expect((await steer.status()).status).toBe("queued");
	expect(provider.state.callCount).toBe(1);
	const retry = await chat.submit({ type: "continue" });
	expect((await retry.wait()).status).toBe("done");
	expect((await steer.wait()).status).toBe("done");
});
