import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, defineWorkflow, ToolResultEntry } from "../src/index.ts";

it("preserves nested runs across tool park and executes unkeyed nested calls fresh after waking", async () => {
	let nestedExecCount = 0;
	let nestedWfCancelled = false;
	let nestedWfCompleted = false;
	const childStarted = Promise.withResolvers<string>();
	const nestedChildWf = defineWorkflow({
		name: "park.child",
		async run(wf) {
			wf.signal.addEventListener("abort", () => {
				nestedWfCancelled = true;
			});
			childStarted.resolve(wf.runId);
			await wf.waitForSignal("hold", [{ signal: "resume", key: "child" }]);
			nestedWfCompleted = true;
			return "child-survived";
		},
	});
	const nestedTool = defineTool({
		name: "bump_counter",
		description: "Increment counter",
		parameters: Type.Object({}),
		structuredOutputSchema: Type.Number(),
		callers: ["tools"],
		replay: "safe",
		async execute() {
			nestedExecCount++;
			return { output: [{ type: "text", text: `count:${nestedExecCount}` }], structuredOutput: nestedExecCount };
		},
	});
	const parkingTool = defineTool({
		name: "park_and_count",
		description: "Calls nested tool before and after parking",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_args, api, ctx) {
			if (!api.wake) {
				const before = await api.executeTool("bump_counter", {}, ctx);
				const nestedWf = api.runWorkflow?.("child", { workflow: "park.child", input: null });
				nestedWf?.catch(() => {});
				await childStarted.promise;
				return {
					kind: "sleep",
					until: api.now() + 1,
					checkpoint: { before: before.structuredOutput ?? null },
				};
			}
			const runId = await childStarted.promise;
			await runtime.engine.sendSignal({ runId, signal: "resume", key: "child", payload: null });
			await runtime.engine.waitForRun(runId, ctx.abortSignal);
			const after = await api.executeTool("bump_counter", {}, ctx);
			return {
				output: [
					{
						type: "text",
						text: `before=${String((api.checkpoint as { before: number }).before)},after=${String(after.structuredOutput)}`,
					},
				],
			};
		},
	});

	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("park_and_count", {})]),
		fauxAssistantMessage([fauxText("All done")]),
	]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();

	const runtime = createRuntime({
		models,
		workflows: [nestedChildWf],
		extensions: [defineExtension({ name: "park-ext", tools: [nestedTool, parkingTool] })],
	});
	try {
		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const agent = await conv.agent();
		expect(agent.tools.map((t) => t.name)).toEqual(["park_and_count"]);
		expect(agent.callable.map((t) => t.name)).toContain("bump_counter");

		const res = await conv.prompt("Run it");
		expect(res.submission.status).toBe("done");
		expect(nestedExecCount).toBe(2);
		expect(nestedWfCancelled).toBe(false);
		expect(nestedWfCompleted).toBe(true);
		const toolEntries = (await conv.entries({}, 20)).items.filter(ToolResultEntry.is);
		const message = toolEntries[0]?.model?.find((m) => m.role === "toolResult");
		const text = message?.content.find((c) => c.type === "text");
		expect(text && "text" in text ? text.text : "").toBe("before=1,after=2");
	} finally {
		await runtime.close();
	}
});
