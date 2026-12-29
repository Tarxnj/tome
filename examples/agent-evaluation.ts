import assert from "node:assert/strict";
import { defineExtension, defineTool } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { runEvaluation } from "@tome/evals";

const models = createModels();
const script = fauxProvider();
models.setProvider(script.provider);
const { provider, id: model } = script.getModel();
script.setResponses([
	fauxAssistantMessage("All done"),
	fauxAssistantMessage([fauxToolCall("tag", { value: "release" })], { stopReason: "toolUse" }),
	fauxAssistantMessage("All done"),
]);

const report = await runEvaluation(
	{
		id: "tag-fixture-v1",
		repeats: 1,
		budget: { maxTrials: 2, timeoutMs: 5_000, maxTurns: 2, maxTokens: 128 },
		variants: [
			{ id: "plain", provider, model },
			{ id: "guide", provider, model, instructions: "Use tag to label a revision." },
		],
		cases: [{ id: "label", prompt: "Label the revision for release.", expected: "release" }],
	},
	{
		models,
		prepare({ task }) {
			const tags: string[] = [];
			const tag = defineTool({
				name: "tag",
				description: "Add a revision label.",
				parameters: Type.Object({ value: Type.String() }),
				async execute({ value }) {
					tags.push(value);
					return { output: [{ type: "text", text: "Added" }] };
				},
			});
			return {
				extensions: [defineExtension({ name: "version-control", tools: [tag] })],
				grade: () => Number(tags.length === 1 && tags[0] === task.expected),
			};
		},
	},
);
assert.equal(report.comparisons[0]?.wins, 1);
console.log(report.comparisons);
