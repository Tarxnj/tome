import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	createRuntime,
	defineExtension,
	defineTool,
	MemoryConversationStore,
	type NestedToolExecutionResult,
} from "../src/index.ts";
import { createAgentActivities } from "../src/activities/index.ts";

async function gatedCall(
	mode: "allow" | "block" | "invalid" | "empty" | "error" | "earlier-block",
	waitMode: "timer" | "signal" = "timer",
) {
	const scripted = fauxProvider();
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const calls: string[] = [];
	let result: NestedToolExecutionResult | undefined;
	const inner = defineTool({
		name: "inner",
		description: "Gated child",
		subject: ({ value }) => ({ value }),
		parameters: Type.Object({ value: Type.Number() }),
		callers: ["tools"],
		async execute(args, api) {
			calls.push(`execute:${args.value}:${api.wake?.kind ?? "none"}`);
			return { output: [{ type: "text", text: "executed" }] };
		},
	});
	const outer = defineTool({
		name: "outer",
		description: "Coordinator",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_args, api, context) {
			result = await api.executeTool("inner", { value: 1 }, context, { key: "child" });
			return { ...(result.output !== undefined && { output: result.output }), isError: result.isError };
		},
	});
	const runtime = createRuntime({
		models,
		extensions: [
			defineExtension({
				name: "rewrite",
				tools: [outer, inner],
				hooks: {
					beforeTool(call, api) {
						if (call.name !== "inner") return;
						calls.push(`rewrite:${call.arguments.value}`);
						if (mode === "earlier-block" && api.wake) return { kind: "block", reason: "policy changed" };
						return { kind: "allow", arguments: { value: Number(call.arguments.value) + 1 } };
					},
				},
			}),
			defineExtension({
				name: "gate",
				hooks: {
					beforeTool(call, api) {
						if (call.name !== "inner") return;
						calls.push(`gate:${call.arguments.value}:${api.wake?.kind ?? "none"}`);
						if (mode === "empty") return { kind: "sleep", sleep: {} };
						if (!api.wake)
							return {
								kind: "sleep",
								sleep:
									waitMode === "timer"
										? { until: api.now() + 5 }
										: { signals: [{ signal: "approve", key: "child" }] },
							};
						if (mode === "error") throw new Error("gate failed");
						if (mode === "block") return { kind: "block", reason: "denied", isError: false };
						return { kind: "allow", arguments: { value: mode === "invalid" ? "bad" : 3 } };
					},
				},
			}),
			defineExtension({
				name: "last",
				hooks: {
					beforeTool(call) {
						if (call.name === "inner") calls.push(`last:${call.arguments.value}`);
					},
				},
			}),
		],
	});
	const parked = Promise.withResolvers<string>();
	runtime.subscribe((event) => {
		if (event.type === "tool_parked" && event.parentRunId) parked.resolve(event.runId);
	});
	try {
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("outer", {}, { id: "outer-call" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		const conversation = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const submission = await conversation.submit({ type: "input", content: "go" });
		if (waitMode === "signal") await runtime.sendSignal(await parked.promise, "approve", "child", { approved: true });
		await submission.wait();
		return { calls, result };
	} finally {
		await runtime.close();
	}
}

describe("Nested beforeTool gates", () => {
	it("durably waits for a timer and reevaluates the full chain from original args", async () => {
		const { calls, result } = await gatedCall("allow");
		expect(calls).toEqual(["rewrite:1", "gate:2:none", "rewrite:1", "gate:2:timeout", "last:3", "execute:3:none"]);
		expect(result?.isError).toBe(false);
		expect(result?.subject).toEqual({ value: 3 });
	});
	for (const waitMode of ["timer", "signal"] as const) {
		it(`rechecks an earlier allowed policy before executing after a later ${waitMode} gate sleeps`, async () => {
			const { calls, result } = await gatedCall("earlier-block", waitMode);
			expect(calls).toEqual(["rewrite:1", "gate:2:none", "rewrite:1"]);
			expect(result?.isError).toBe(true);
			expect(result?.diagnostics[0]?.message).toBe("policy changed");
		});
	}

	it("honors a non-error block after waking without executing", async () => {
		const { calls, result } = await gatedCall("block");
		expect(calls).toEqual(["rewrite:1", "gate:2:none", "rewrite:1", "gate:2:timeout"]);
		expect(result?.isError).toBe(false);
		expect(result?.diagnostics[0]?.message).toBe("denied");
		expect(result?.subject).toBeUndefined();
	});
	it("validates rewritten arguments after waking", async () => {
		const { calls, result } = await gatedCall("invalid");
		expect(calls).toEqual(["rewrite:1", "gate:2:none", "rewrite:1", "gate:2:timeout"]);
		expect(result?.isError).toBe(true);
	});
	it("fails closed when the resumed gate throws", async () => {
		const { calls, result } = await gatedCall("error");
		expect(calls).toEqual(["rewrite:1", "gate:2:none", "rewrite:1", "gate:2:timeout"]);
		expect(result?.isError).toBe(true);
		expect(result?.diagnostics[0]?.message).toBe("beforeTool hook failed: gate failed");
	});

	it("fails closed for engines without activity.startChild", async () => {
		const models = createModels();
		const store = new MemoryConversationStore();
		let nested: NestedToolExecutionResult | undefined;
		let executions = 0;
		const inner = defineTool({
			name: "inner",
			description: "Child",
			parameters: Type.Object({}),
			callers: ["tools"],
			async execute() {
				executions++;
				return {};
			},
		});
		const outer = defineTool({
			name: "outer",
			description: "Parent",
			parameters: Type.Object({}),
			async execute(_args, api, context) {
				nested = await api.executeTool("inner", {}, context);
				return {};
			},
		});
		const runtime = createRuntime({
			models,
			store,
			extensions: [
				defineExtension({
					name: "gate",
					tools: [inner, outer],
					hooks: {
						beforeTool(call) {
							if (call.name === "inner") return { kind: "sleep", sleep: { until: 1 } };
							return undefined;
						},
					},
				}),
			],
		});
		const activities = createAgentActivities({
			models: () => models,
			store,
			stream: runtime.stream,
			registry: runtime.registry,
		});
		try {
			const conversation = await runtime.createConversation();
			const [entry] = await store.appendEntries(conversation.id, [
				{
					kind: "tome.assistant",
					model: [fauxAssistantMessage([fauxToolCall("outer", {}, { id: "call" })], { stopReason: "toolUse" })],
				},
			]);
			await activities.activities["tool.exec"](
				{ conversationId: conversation.id, assistantEntryId: expectPresent(entry).id, callId: "call", args: {} },
				{ runId: "no-children", stepKey: "exec", attempt: 1, signal: new AbortController().signal },
			);
			expect(executions).toBe(0);
			expect(nested?.diagnostics[0]?.code).toBe("invalid_gate");
			expect(nested?.diagnostics[0]?.message).toContain("activity.startChild");
		} finally {
			await activities.close();
			await runtime.close();
			await store.close();
		}
	});

	it("rejects empty sleep gates before execution", async () => {
		const { result } = await gatedCall("empty");
		expect(result?.diagnostics[0]?.code).toBe("invalid_gate");
	});
});
