import { expect, test } from "vitest";
import { stream } from "../src/api/mistral/chat-completions.ts";
import type { Model } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const model: Model<"mistral-conversations"> = {
	id: "stream-contract",
	name: "Stream contract",
	api: "mistral-conversations",
	provider: "mistral",
	baseUrl: "https://transport.invalid",
	reasoning: false,
	input: ["text"],
	contextWindow: 10000,
	maxTokens: 1000,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const context = normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 0 }] });
const final = 'data: {"choices":[{"finish_reason":"stop","delta":{"content":"ready"}}]}';

test.each([[true], [7], [["file"]]])(
	"rejects malformed tool arguments %j instead of dispatching an empty call",
	async (args) => {
		const delta = { tool_calls: [{ id: "a", function: { name: "read", arguments: args } }] };
		const raw = { choices: [{ delta, finish_reason: "tool_calls" }] };
		const result = await stream(model, context, {
			apiKey: "offline",
			fetch: async () => new Response(`data: ${JSON.stringify(raw)}\n\n`),
		}).result();
		expect(result.stopReason).toBe("error");
	},
);

test("an invalid prompt count cannot create negative cache reads or corrupt total usage", async () => {
	const raw = {
		usage: { prompt_tokens: -10, completion_tokens: 4, total_tokens: -6, num_cached_tokens: 5 },
		choices: [],
	};
	const result = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => new Response(`data: ${JSON.stringify(raw)}\n\n${final}`),
	}).result();
	expect(result.usage).toMatchObject({ input: 0, output: 4, cacheRead: 0, totalTokens: 4 });
});

test.each([
	{
		name: "invalid counters",
		frames: [
			{ prompt_tokens: 12, completion_tokens: 3, num_cached_tokens: 4 },
			{ completion_tokens: 5 },
			{ prompt_tokens: -1, completion_tokens: 1.5, num_cached_tokens: -2 },
		],
	},
	{ name: "cache first", frames: [{ num_cached_tokens: 4 }, { prompt_tokens: 12 }, { completion_tokens: 5 }] },
	{ name: "prompt first", frames: [{ prompt_tokens: 12 }, { num_cached_tokens: 4 }, { completion_tokens: 5 }] },
])("Mistral keeps priced counts across sparse usage frames with $name", async ({ frames }) => {
	const body = frames.map((usage) => `data: ${JSON.stringify({ choices: [], usage })}\n\n`).join("");
	const priced = { ...model, cost: { input: 2, output: 8, cacheRead: 1, cacheWrite: 0 } };
	const result = await stream(priced, context, {
		apiKey: "offline",
		fetch: async () => new Response(body + final),
	}).result();
	expect(result).toMatchObject({
		stopReason: "stop",
		usage: { input: 8, output: 5, cacheRead: 4, totalTokens: 17 },
	});
	expect(result.usage.cost.total).toBeCloseTo(0.00006, 12);
});

test("a reported zero prompt limits later Mistral cache reads", async () => {
	const frames = [{ prompt_tokens: 0 }, { num_cached_tokens: 4 }, { completion_tokens: 5 }];
	const body = frames.map((usage) => `data: ${JSON.stringify({ choices: [], usage })}\n\n`).join("");
	const result = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => new Response(body + final),
	}).result();
	expect(result.usage).toMatchObject({ input: 0, output: 5, cacheRead: 0, totalTokens: 5 });
});

test("rejects unsafe total usage when the provider omits the total", async () => {
	const raw = { choices: [], usage: { prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 1 } };
	const result = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => new Response(`data: ${JSON.stringify(raw)}\n\n${final}`),
	}).result();
	expect(result).toMatchObject({ stopReason: "error", usage: { input: 0, output: 0, totalTokens: 0 } });
});

test.each(["", ": keepalive\n\n"])("an unterminated final SSE frame is consumed after a prefix %j", async (prefix) => {
	const result = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => new Response(prefix + final),
	}).result();
	expect(result).toMatchObject({ content: [{ type: "text", text: "ready" }], stopReason: "stop" });
});

test.each([
	"null",
	"[]",
	"{}",
	'{"choices":null}',
	'{"choices":[{"finish_reason":"tool_calls","delta":{"tool_calls":[{"id":{},"function":{"name":"read"}}]}}]}',
	'{"choices":[{"finish_reason":"stop","delta":{"content":[{"type":"text","text":42}]}}]}',
])("an invalid SSE value %s fails the stream without emitting an answer", async (data) => {
	const result = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => new Response(`data: ${data}\n\n`),
	}).result();
	expect(result).toMatchObject({
		content: [],
		stopReason: "error",
		errorMessage: "Invalid Mistral streaming event",
	});
});

test("a successful stream contains a reader cancellation failure and forwards the session affinity header", async () => {
	let cancellations = 0;
	const result = await stream(model, context, {
		apiKey: "offline",
		sessionId: "session-affinity",
		fetch: async (_url, request) => {
			expect(new Headers(request?.headers).get("x-affinity")).toBe("session-affinity");
			return new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(`${final}\n\ndata: [DONE]\n\n`));
					},
					cancel() {
						cancellations++;
						return Promise.reject(new Error("Connection closed during cancellation"));
					},
				}),
			);
		},
	}).result();
	expect(result).toMatchObject({ content: [{ type: "text", text: "ready" }], stopReason: "stop" });
	expect(cancellations).toBe(1);
});

test("cancelling a live stream contains a rejected reader cancellation and preserves its partial answer", async () => {
	const cancellation = new AbortController();
	let cancellations = 0;
	const response = stream(model, context, {
		apiKey: "offline",
		signal: cancellation.signal,
		fetch: async () =>
			new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(
							new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'),
						);
					},
					cancel() {
						cancellations++;
						return Promise.reject(new Error("Connection closed while cancelling"));
					},
				}),
			),
	});
	for await (const event of response)
		if (event.type === "text_delta") cancellation.abort(new Error("Caller cancelled"));
	expect(await response.result()).toMatchObject({
		stopReason: "aborted",
		content: [{ type: "text", text: "partial" }],
	});
	expect(cancellations).toBe(1);
});

test("an absent response body is reported before creating a model answer", async () => {
	const result = await stream(model, context, { apiKey: "offline", fetch: async () => new Response(null) }).result();
	expect(result).toMatchObject({ content: [], stopReason: "error", errorMessage: "Mistral response has no body" });
});

test.each([
	["offline", '"offline"'],
	[{ kind: "connection_lost" }, '{"kind":"connection_lost"}'],
	[undefined, "undefined"],
] as const)("non-Error transport rejection %j is converted into a readable stream error", async (reason, message) => {
	const result = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => {
			throw reason;
		},
	}).result();
	expect(result).toMatchObject({ stopReason: "error", errorMessage: message });
});

test("cyclic transport errors remain printable and oversized HTTP error bodies stay bounded", async () => {
	const reason: { cause?: unknown } = {};
	reason.cause = reason;
	const rejected = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => {
			throw reason;
		},
	}).result();
	expect(rejected).toMatchObject({ stopReason: "error", errorMessage: "[object Object]" });
	const oversized = await stream(model, context, {
		apiKey: "offline",
		fetch: async () => new Response("x".repeat(5000), { status: 503 }),
	}).result();
	expect(oversized.stopReason).toBe("error");
	expect(oversized.errorMessage).toBe(`Mistral API error (503): ${"x".repeat(4000)}... [truncated 1000 chars]`);
});

test("accounts for a nested provider cache report", async () => {
	const usage = { prompt_tokens: 12, prompt_tokens_details: { cached_tokens: 8 }, completion_tokens: 3 };
	const raw = { usage, choices: [{ finish_reason: "stop", delta: { content: "done" } }] };
	const result = await stream(model, context, {
		apiKey: "fixture",
		fetch: async () => new Response(`data: ${JSON.stringify(raw)}\n\n`),
	}).result();
	expect(result.usage).toMatchObject({ input: 4, cacheRead: 8, output: 3, totalTokens: 15 });
});

test("a stalled response handler times out and releases the unopened stream", async () => {
	let cancelled = 0;
	const body = new ReadableStream<Uint8Array>({
		cancel: () => {
			cancelled++;
		},
	});
	const result = await stream(model, context, {
		apiKey: "fixture",
		timeoutMs: 25,
		maxRetries: 0,
		fetch: async () => new Response(body),
		onResponse: () => new Promise<void>(() => {}),
	}).result();
	expect(result).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("timed out after 25ms") });
	expect(cancelled).toBe(1);
	expect(body.locked).toBe(false);
});

test("cancellation during stream cleanup preserves the partial content and the caller's reason", async () => {
	const cancel = new AbortController();
	const response = stream(model, context, {
		signal: cancel.signal,
		apiKey: "fixture",
		fetch: async () =>
			new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(`${final}\n\ndata: [DONE]\n\n`));
					},
					cancel() {
						cancel.abort(new Error("Cancelled by owner"));
					},
				}),
			),
	});
	expect(await response.result()).toMatchObject({
		stopReason: "aborted",
		errorMessage: "Cancelled by owner",
		content: [{ text: "ready" }],
	});
});
