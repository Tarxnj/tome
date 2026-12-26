import { pendingAssistantMessage } from "../src/internal/assistant-message.ts";
import { expect, it } from "vitest";
import { stream as streamTomeMessages } from "../src/api/tome/messages.ts";
import { stream as streamAnthropic } from "../src/api/anthropic/messages.ts";
import { convertMessages as convertGoogleMessages } from "../src/api/google/protocol.ts";
import { googleRequest } from "../src/api/google/request.ts";
import { mistralRequest } from "../src/api/mistral/request.ts";
import { consumeMistral } from "../src/api/mistral/stream.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { FetchFunction, Model } from "../src/types.ts";
import { AssistantMessageEventStream } from "../src/utils/event-stream.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

it("does not crash OpenRouter Anthropic message_delta when event.usage is omitted and preserves tool_use input without deltas", async () => {
	const model: Model<"anthropic-messages"> = {
		id: "anthropic/claude-sonnet-4",
		name: "Claude Sonnet",
		api: "anthropic-messages",
		provider: "openrouter",
		baseUrl: "https://openrouter.ai/api/v1",
		reasoning: false,
		input: ["text"],
		contextWindow: 200_000,
		maxTokens: 4096,
		cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
	};
	const sse = [
		'event: message_start\ndata: {"type":"message_start","message":{"id":"m1","type":"message","role":"assistant","content":[],"model":"anthropic/claude-sonnet-4","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":0}}}\n\n',
		'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"lookup","input":{"query":"tome"}}}\n\n',
		'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
		'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null}}\n\n',
		'event: message_stop\ndata: {"type":"message_stop"}\n\n',
	].join("");
	const fetch: FetchFunction = async () =>
		new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
	const msg = await streamAnthropic(
		model,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
		{ apiKey: "or-key", fetch },
	).result();
	expect(msg.stopReason).toBe("toolUse");
	expect(msg.content).toEqual([{ type: "toolCall", id: "tu_1", name: "lookup", arguments: { query: "tome" } }]);
});

it("times out a stalled error response", async () => {
	const tomeModel: Model<"tome-messages"> = {
		id: "m",
		name: "M",
		api: "tome-messages",
		provider: "remote",
		baseUrl: "https://remote.invalid",
		reasoning: false,
		input: ["text"],
		contextWindow: 10000,
		maxTokens: 1000,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const stalled = await streamTomeMessages(
		tomeModel,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
		{
			apiKey: "k",
			timeoutMs: 30,
			maxRetries: 0,
			fetch: async () => new Response(new ReadableStream({ start() {} }), { status: 502 }),
		},
	).result();
	expect(stalled.stopReason).toBe("error");
	expect(stalled.errorMessage).toMatch(/timed out/i);
});

it("reports a circular provider error", async () => {
	const anthropicModel: Model<"anthropic-messages"> = {
		id: "claude-sonnet-4",
		name: "Claude",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://provider.invalid",
		reasoning: false,
		input: ["text"],
		contextWindow: 10000,
		maxTokens: 1000,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const circular: Record<string, unknown> = {};
	circular.self = circular;
	const failed = await streamAnthropic(
		anthropicModel,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
		{
			apiKey: "k",
			onPayload() {
				throw circular;
			},
		},
	).result();
	expect(failed.stopReason).toBe("error");
	expect(failed.errorMessage).toBe("[object Object]");
});

it("keeps system rules and omits images for a text-only model", () => {
	const googleModel: Model<"google-generative-ai"> = {
		id: "gemini-2.5-flash",
		name: "Gemini",
		api: "google-generative-ai",
		provider: "google",
		baseUrl: "https://generativelanguage.googleapis.com",
		reasoning: false,
		input: ["text"],
		contextWindow: 100_000,
		maxTokens: 4096,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const req = googleRequest(
		googleModel,
		normalizeContext({
			messages: [
				{ role: "user", content: "one", timestamp: 1 },
				{ role: "system", content: "Mid system rule", timestamp: 2 },
				{ role: "user", content: "two", timestamp: 3 },
			],
		}),
		{},
	);
	expect(req.config?.systemInstruction).toContain("Mid system rule");
	const contents = convertGoogleMessages(
		googleModel,
		normalizeContext({
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "caption" },
						{ type: "image", mimeType: "image/png", data: "AA==" },
					],
					timestamp: 1,
				},
			],
		}),
	);
	expect(contents[0]?.parts?.some((p) => "inlineData" in p)).toBe(false);
});

const mistralModel: Model<"mistral-conversations"> = {
	id: "mistral-large",
	name: "Mistral",
	api: "mistral-conversations",
	provider: "mistral",
	baseUrl: "https://api.mistral.ai",
	reasoning: false,
	input: ["text"],
	contextWindow: 100_000,
	maxTokens: 4096,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

it("assigns indices to parallel tool calls", () => {
	const mReq = mistralRequest(
		mistralModel,
		normalizeContext({
			messages: [
				fauxAssistantMessage([
					{ type: "toolCall", id: "callAAAAA", name: "a", arguments: {} },
					{ type: "toolCall", id: "callBBBBB", name: "b", arguments: {} },
				]),
			],
		}),
		{},
	);
	const assistantWire = mReq.messages.find((m) => m.role === "assistant");
	expect(assistantWire && "toolCalls" in assistantWire ? assistantWire.toolCalls?.map((c) => c.index) : []).toEqual([
		0, 1,
	]);
});

it("merges a tool ID that arrives after the arguments", async () => {
	const mOut = pendingAssistantMessage(mistralModel);
	const mEvents = new AssistantMessageEventStream();
	async function* lateIdChunks() {
		yield {
			choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "lookup", arguments: '{"a":' } }] } }],
		};
		yield {
			choices: [
				{
					delta: { tool_calls: [{ index: 0, id: "real12345", function: { name: "lookup", arguments: "1}" } }] },
				},
			],
		};
	}
	await consumeMistral(lateIdChunks(), mistralModel, mOut, mEvents, undefined);
	expect(mOut.content).toEqual([{ type: "toolCall", id: "real12345", name: "lookup", arguments: { a: 1 } }]);
});

it("keeps a Unicode character split across stream frames and drops unmatched halves", async () => {
	const output = pendingAssistantMessage(mistralModel);
	const stream = new AssistantMessageEventStream();
	async function* fragments() {
		for (const content of ["A\ud83c", "", "\udfbc", "\ud800B", "C\udc00", "\ud800"])
			yield { choices: [{ delta: { content } }] };
	}
	await consumeMistral(fragments(), mistralModel, output, stream, undefined);
	stream.end(output);
	const events = [];
	for await (const event of stream) events.push(event);
	expect(events.map((e) => e.type)).toEqual([
		"text_start",
		"text_delta",
		"text_delta",
		"text_delta",
		"text_delta",
		"text_end",
	]);
	expect(events.flatMap((e) => (e.type === "text_delta" ? [e.delta] : [])).join("")).toEqual("A🎼BC");
	expect(output.content).toEqual([{ type: "text", text: "A🎼BC" }]);
});
