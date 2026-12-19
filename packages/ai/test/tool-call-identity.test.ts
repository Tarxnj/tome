import { expectPresent } from "../../../test/expect-present.ts";
import { expect, it } from "vitest";
import { stream as streamOpenAIResponses } from "../src/api/openai/responses.ts";
import { transformMessages } from "../src/api/shared/transform-messages.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { AssistantMessage, Model } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const responsesModel: Model<"openai-responses"> = {
	id: "gpt-5",
	name: "GPT-5",
	api: "openai-responses",
	provider: "openai",
	baseUrl: "https://api.openai.com/v1",
	reasoning: true,
	input: ["text"],
	contextWindow: 100_000,
	maxTokens: 4096,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

it("preserves disabled reasoning and an explicit null summary", async () => {
	let offPayload: Record<string, unknown> | undefined;
	await streamOpenAIResponses(
		responsesModel,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
		{
			apiKey: "test-key",
			reasoningEffort: "none" as never,
			reasoningSummary: "detailed",
			onPayload(payload) {
				offPayload = payload as Record<string, unknown>;
				throw new Error("stop-after-payload");
			},
		},
	).result();
	expect(offPayload?.reasoning).toEqual({ effort: "none" });
	let nullSummaryPayload: Record<string, unknown> | undefined;
	await streamOpenAIResponses(
		responsesModel,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
		{
			apiKey: "test-key",
			reasoningEffort: "high",
			reasoningSummary: null,
			onPayload(payload) {
				nullSummaryPayload = payload as Record<string, unknown>;
				throw new Error("stop-after-payload");
			},
		},
	).result();
	expect(nullSummaryPayload?.reasoning).toEqual({ effort: "high", summary: null });
});

it("drops orphan results and preserves the order of colliding tool calls", () => {
	const targetModel: Model<"anthropic-messages"> = {
		id: "claude-sonnet-4-5",
		name: "Claude",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: true,
		input: ["text"],
		contextWindow: 200_000,
		maxTokens: 4096,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const transformed = transformMessages(
		[
			{ role: "user", content: "go", timestamp: 1 },
			{
				...fauxAssistantMessage([{ type: "toolCall", id: "aborted-call", name: "t", arguments: {} }]),
				stopReason: "aborted",
			},
			{
				role: "toolResult",
				toolCallId: "aborted-call",
				toolName: "t",
				content: [{ type: "text", text: "orphan" }],
				isError: false,
				timestamp: 2,
			},
			fauxAssistantMessage([
				{ type: "toolCall", id: "call:1", name: "t", arguments: {} },
				{ type: "toolCall", id: "call.1", name: "t", arguments: {} },
			]),
			{
				role: "toolResult",
				toolCallId: "call:1",
				toolName: "t",
				content: [{ type: "text", text: "r1" }],
				isError: false,
				timestamp: 3,
			},
			{
				role: "toolResult",
				toolCallId: "call.1",
				toolName: "t",
				content: [{ type: "text", text: "r2" }],
				isError: false,
				timestamp: 4,
			},
		],
		targetModel,
		(id) => id.replace(/[^\w-]/g, "_").slice(0, 64),
	);
	expect(transformed.some((m) => m.role === "toolResult" && m.toolCallId === "aborted-call")).toBe(false);
	const assistant = expectPresent(transformed.find((m): m is AssistantMessage => m.role === "assistant"));
	const callIds = assistant.content.filter((b) => b.type === "toolCall").map((b) => b.id);
	expect(callIds).toHaveLength(2);
	expect(new Set(callIds).size).toBe(2);
	const resultIds = transformed.filter((m) => m.role === "toolResult").map((m) => m.toolCallId);
	expect(resultIds).toEqual(callIds);
});

it("reserves native IDs before converting earlier calls", () => {
	const foreignThenNative = transformMessages(
		[
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call:1", name: "a", arguments: {} }],
				api: "anthropic-messages",
				provider: "anthropic",
				model: "claude",
				usage: fauxAssistantMessage([]).usage,
				stopReason: "toolUse",
				timestamp: 1,
			},
			{
				role: "toolResult",
				toolCallId: "call:1",
				toolName: "a",
				content: [{ type: "text", text: "ok" }],
				isError: false,
				timestamp: 2,
			},
			{
				role: "assistant",
				content: [{ type: "toolCall", id: "call_1", name: "b", arguments: {} }],
				api: responsesModel.api,
				provider: responsesModel.provider,
				model: responsesModel.id,
				usage: fauxAssistantMessage([]).usage,
				stopReason: "toolUse",
				timestamp: 3,
			},
		],
		responsesModel,
		(id) => id.replace(/[^a-zA-Z0-9_]/g, "_"),
	);
	const assistantIds = foreignThenNative
		.filter((m): m is AssistantMessage => m.role === "assistant")
		.flatMap((m) => m.content.filter((b) => b.type === "toolCall").map((b) => b.id));
	expect(new Set(assistantIds).size).toBe(2);
	expect(assistantIds[1]).toBe("call_1");
});
