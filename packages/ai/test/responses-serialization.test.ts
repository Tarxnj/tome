import { expect, test } from "vitest";
import { stream as azureStream } from "../src/api/azure/responses.ts";
import { stream as openaiStream } from "../src/api/openai/responses.ts";
import type { Model, StreamOptions } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const model: Model<"openai-responses"> = {
	id: "test",
	name: "Test",
	api: "openai-responses",
	provider: "openai",
	baseUrl: "https://offline.invalid/v1",
	reasoning: false,
	input: ["text"],
	contextWindow: 32_000,
	maxTokens: 1024,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const context = normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 1 }] });
const azure: Model<"azure-openai-responses"> = { ...model, api: "azure-openai-responses", provider: "azure" };
const initialKeys = ["role", "content", "api", "provider", "model"];
const finalKeys = ["usage", "stopReason", "timestamp", "errorMessage", "durationMs"];

test.each([false, true])("OpenAI error serialization preserves message order with effort=%s", async (thinking) => {
	const result = await openaiStream(
		{ ...model, reasoning: thinking, compat: { supportsMidConvoEffort: true } },
		context,
		{
			apiKey: "sk-offline",
			...(thinking && { reasoningEffort: "high" }),
			onPayload() {
				throw new Error("captured");
			},
		},
	).result();
	expect(result.stopReason).toBe("error");
	expect(Object.keys(result)).toEqual([...initialKeys, ...(thinking ? ["providerThinkingLevel"] : []), ...finalKeys]);
});

test("Azure error serialization preserves message order", async () => {
	const result = await azureStream(azure, context, {
		apiKey: "offline",
		env: {},
		onPayload() {
			throw new Error("captured");
		},
	}).result();
	expect(Object.keys(result)).toEqual([...initialKeys, ...finalKeys]);
});

test("Azure payload callbacks observe the request field order", async () => {
	let keys: string[] = [];
	await azureStream(azure, context, {
		apiKey: "offline",
		env: {},
		onPayload(payload) {
			keys = Object.keys(payload as object);
			throw new Error("captured");
		},
	}).result();
	expect(keys).toEqual(["model", "input", "stream", "prompt_cache_key", "store"]);
});

test("Azure omits disabled cache keys and unsupported output limits from the wire request", async () => {
	let sent: unknown;
	await azureStream({ ...azure, compat: { supportsMaxOutputTokens: false } }, context, {
		apiKey: "offline",
		env: {},
		sessionId: "session",
		cacheRetention: "none",
		maxTokens: 64,
		fetch: async (_url, init) => {
			sent = JSON.parse(String(init?.body));
			return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n', {
				headers: { "content-type": "text/event-stream" },
			});
		},
	}).result();
	expect(sent).toHaveProperty("stream", true);
	expect.soft(sent).not.toHaveProperty("prompt_cache_key");
	expect(sent).not.toHaveProperty("max_output_tokens");
});

test.each(["OpenAI", "Azure"])("%s sampling overrides respect cache and output limits", async (provider) => {
	const prefix = `${"k".repeat(63)}🪐`;
	const samplingParams = { prompt_cache_key: "override", max_output_tokens: 32, top_p: 0.7 };
	for (const mode of ["none", "disabled", "limited", "enabled"]) {
		let observed: unknown, sent: unknown;
		const compat = {
			supportsMaxOutputTokens: mode !== "limited",
			promptCacheKeyMode: mode === "disabled" ? "disabled" : "auto",
		} as const;
		const options: StreamOptions = {
			apiKey: "sk-offline",
			env: {},
			sessionId: "initial",
			cacheRetention: mode === "none" ? "none" : "short",
			samplingParams: mode === "enabled" ? { ...samplingParams, prompt_cache_key: `${prefix}tail` } : samplingParams,
			onPayload(payload) {
				observed = structuredClone(payload);
			},
			fetch: async (_url, init) => {
				sent = JSON.parse(String(init?.body));
				return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n', {
					headers: { "content-type": "text/event-stream" },
				});
			},
		};
		const source =
			provider === "Azure"
				? azureStream({ ...azure, compat }, context, options)
				: openaiStream({ ...model, compat }, context, options);
		expect((await source.result()).stopReason).toBe("stop");
		expect(sent).toHaveProperty("top_p", 0.7);
		if (mode === "none" || mode === "disabled") expect.soft(sent, mode).not.toHaveProperty("prompt_cache_key");
		else {
			const expected = mode === "enabled" ? prefix : "override";
			expect.soft(observed, mode).toHaveProperty("prompt_cache_key", expected);
			expect.soft(sent, mode).toHaveProperty("prompt_cache_key", expected);
		}
		if (mode === "limited") expect.soft(sent, mode).not.toHaveProperty("max_output_tokens");
		else expect.soft(sent, mode).toHaveProperty("max_output_tokens", 32);
	}
});

test("OpenAI payload callbacks observe the request field order", async () => {
	let keys: string[] = [];
	await openaiStream(model, context, {
		apiKey: "sk-offline",
		onPayload(payload) {
			keys = Object.keys(payload as object);
			throw new Error("captured");
		},
	}).result();
	expect(keys).toEqual([
		"model",
		"input",
		"stream",
		"prompt_cache_key",
		"prompt_cache_retention",
		"prompt_cache_options",
		"store",
	]);
});

test.each([
	{ level: "none", summary: "concise", map: {}, expected: { effort: "none" } },
	{ level: "high", summary: null, map: { high: "extended" }, expected: { effort: "extended", summary: null } },
	{ level: "none", summary: null, map: { off: null }, expected: undefined },
	{ level: undefined, summary: "detailed", map: {}, expected: { effort: "medium", summary: "detailed" } },
] as const)(
	"preserves the requested Azure reasoning fields for $level with summary $summary",
	async ({ level, summary, map, expected }) => {
		let captured: unknown;
		await azureStream({ ...azure, reasoning: true, thinkingLevelMap: map }, context, {
			apiKey: "offline",
			env: {},
			...(level !== undefined && { reasoningEffort: level }),
			reasoningSummary: summary,
			onPayload(body) {
				captured = body;
				throw new Error("captured");
			},
		}).result();
		expect(captured).toHaveProperty("stream", true);
		if (expected) expect(captured).toHaveProperty("reasoning", expected);
		else expect(captured).not.toHaveProperty("reasoning");
		if (expected && "summary" in expected)
			expect(captured).toHaveProperty("include", ["reasoning.encrypted_content"]);
		else expect(captured).not.toHaveProperty("include");
	},
);
