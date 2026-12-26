import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expect, it } from "vitest";
import {
	createRuntime,
	defineExtension,
	defineTool,
	invalidPark,
	ToolResultEntry,
	wrapExecution,
} from "../src/index.ts";
import { copyArguments } from "../src/tools/tool-input.ts";

const job = defineTool({
	name: "snooze",
	description: "Runs after a signal",
	parameters: Type.Object({}),
	async execute() {
		return { output: [] };
	},
});
it("rejects malformed waits before an extension can register a listener", () => {
	expect(invalidPark(job, { kind: "wait", runIds: [] }, {})).toMatch(/at least one/);
	expect(invalidPark(job, { kind: "wait", runIds: ["x"], until: 10 }, {})).toMatch(/policy any/);
	expect(invalidPark(job, { kind: "wait", runIds: ["x"], until: 0.5, policy: "any" }, {})).toMatch(/integer/);
	expect(invalidPark(job, { kind: "wait", runIds: [""] }, {})).toMatch(/runId/);
	expect(invalidPark(job, { kind: "wait", runIds: ["x", "x"] }, {})).toMatch(/duplicate/i);
	expect(invalidPark(job, { kind: "sleep", until: Infinity }, {})).toMatch(/finite/);
	expect(invalidPark(job, { kind: "sleep", until: NaN }, {})).toMatch(/finite/);
});
it("does not let a wrapper invent a suspension", () => {
	const wrapped = wrapExecution(job, (base) => ({ ...base }));
	expect(invalidPark(wrapped, { kind: "wait", runIds: ["x"] }, {})).toMatch(/its base did not return/);
});
it("rejects non-object arguments at the tool boundary", () => {
	for (const value of [1, null, ["unexpected"]]) expect(() => copyArguments(value)).toThrow(/JSON object/);
});
it("returns a tool error for a nonfinite gate deadline and keeps processing the turn", async () => {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const { provider, id: modelId } = scripted.getModel();
	scripted.setResponses([fauxAssistantMessage([fauxToolCall("snooze", {})]), fauxAssistantMessage("finished")]);
	const runtime = createRuntime({
		models,
		extensions: [
			defineExtension({
				name: "scheduling",
				tools: [job],
				hooks: {
					beforeTool() {
						return { kind: "sleep", sleep: { until: Infinity } };
					},
				},
			}),
		],
	});
	try {
		const conv = await runtime.createConversation({ agent: { model: { provider, modelId } } });
		const res = await conv.prompt("Schedule");
		expect(res.submission.status).toBe("done");
		const result = (await conv.entries()).items.find(ToolResultEntry.is);
		expect(result?.data).toMatchObject({ diagnostics: [{ code: "invalid_gate" }] });
	} finally {
		await runtime.close();
	}
});

it.each([
	[{ kind: "wait", policy: "first", runIds: ["a"] }, /policy/],
	[{ kind: "wait", cancelRemaining: "false", runIds: ["a"] }, /boolean/],
	[{ kind: "sleep", signals: [{ signal: 1, key: "test" }] }, /signal and key/],
	[{ kind: "sleep", signals: new Array(1) }, /signal and key/],
	[{ kind: "wait", runIds: new Array(1) }, /runId/],
] as const)("rejects a malformed JavaScript suspension %o", (value, reason) => {
	const problem: unknown = Reflect.apply(invalidPark, undefined, [job, value, {}]);
	expect(problem).toMatch(reason);
});
