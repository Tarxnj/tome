import { expect, it } from "vitest";
import { stream as streamGoogle } from "../src/api/google/generative-ai.ts";
import { getCacheWarmingDelayMs } from "../src/cache-warming.ts";
import { parseCanonicalUsage } from "../src/internal/canonical-usage.ts";
import { fauxAssistantMessage, fauxProvider } from "../src/providers/faux.ts";
import { openRouterImageCost } from "../src/providers/openrouter-catalog.ts";
import type { AssistantMessage, FetchFunction, Model } from "../src/types.ts";
import { isContextOverflow } from "../src/utils/overflow.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

it("returns undefined from getCacheWarmingDelayMs for NaN and Infinity", () => {
	expect(getCacheWarmingDelayMs(Number.NaN)).toBeUndefined();
	expect(getCacheWarmingDelayMs(Number.POSITIVE_INFINITY)).toBeUndefined();
});

it("clamps negative Google prompt input token counts when cachedContentTokenCount exceeds promptTokenCount", async () => {
	const model: Model<"google-generative-ai"> = {
		id: "gemini-2.5-flash",
		name: "Gemini",
		api: "google-generative-ai",
		provider: "google",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		reasoning: false,
		input: ["text"],
		contextWindow: 100_000,
		maxTokens: 4096,
		cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 },
	};
	const body = `data: ${JSON.stringify({
		candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }],
		usageMetadata: {
			promptTokenCount: 10,
			cachedContentTokenCount: 25,
			candidatesTokenCount: 5,
			totalTokenCount: 15,
		},
	})}\n\n`;
	const fetch: FetchFunction = async () =>
		new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
	const msg = await streamGoogle(
		model,
		normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
		{ apiKey: "g-key", fetch },
	).result();
	expect(msg.stopReason).toBe("stop");
	expect(msg.usage.input).toBeGreaterThanOrEqual(0);
});

it("rejects negative and nonfinite counts", () => {
	const faux = fauxProvider();
	expect(parseCanonicalUsage({ input: Number.NaN }, faux.getModel())).toBeUndefined();
	expect(parseCanonicalUsage({ output: -1 }, faux.getModel())).toBeUndefined();
});

it("keeps a total-only usage report without guessing the input and output split", () => {
	expect(parseCanonicalUsage({ totalTokens: 21 }, fauxProvider().getModel())).toMatchObject({
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 21,
	});
});

it.each([-1, Number.MAX_VALUE])("uses the catalog for an unsafe bill of %s and discards unsafe counts", (total) => {
	const provider = fauxProvider({
		models: [{ id: "priced", cost: { input: 2, output: 8, cacheRead: 1, cacheWrite: 3 } }],
	});
	const usage = parseCanonicalUsage(
		{
			input: 7,
			output: Number.MAX_VALUE,
			cacheRead: 2,
			cacheWrite: 0.7,
			totalTokens: 0,
			cost: { total, totalFromProvider: true },
		},
		provider.getModel(),
	);
	expect(usage).toMatchObject({ input: 7, output: 0, cacheRead: 2, cacheWrite: 0, totalTokens: 9 });
	expect(usage?.cost.total).toBeCloseTo(0.000016, 12);
	expect(usage?.cost.totalFromProvider).toBe(false);
});

it("derives missing Google usage totals without adding invalid output and reasoning counts", async () => {
	const model = {
		...fauxProvider().getModel(),
		api: "google-generative-ai" as const,
		baseUrl: "https://fixture.invalid/v1",
	};
	const frame = {
		candidates: [{ finishReason: "STOP", content: { parts: [{ text: "ok" }] } }],
		usageMetadata: {
			promptTokenCount: 20,
			cachedContentTokenCount: 5,
			candidatesTokenCount: 8,
			thoughtsTokenCount: -3,
		},
	};
	const result = await streamGoogle(
		model,
		normalizeContext({ messages: [{ role: "user", content: "Hi", timestamp: 0 }] }),
		{
			apiKey: "offline",
			fetch: async () =>
				new Response(`data: ${JSON.stringify(frame)}\n\n`, { headers: { "content-type": "text/event-stream" } }),
		},
	).result();
	expect(result.usage).toMatchObject({ input: 15, cacheRead: 5, output: 8, reasoning: 0, totalTokens: 28 });
});

it("includes cache writes in the overflow check", () => {
	const cacheWriteMsg: AssistantMessage = {
		...fauxAssistantMessage([]),
		stopReason: "length",
		usage: {
			input: 5,
			output: 0,
			cacheRead: 0,
			cacheWrite: 200_000,
			totalTokens: 200_005,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	};
	expect(isContextOverflow(cacheWriteMsg, 200_000)).toBe(true);
});

it("ignores malformed and overflowing prices while preserving valid decimal rates", () => {
	const cost = openRouterImageCost({
		prompt: "1e308",
		completion: "0.000002invalid",
		input_cache_read: "4e-6",
		image_output: "1e309",
	});
	expect(cost).toEqual({ input: 0, output: 0, cacheRead: 4, cacheWrite: 0, imageOutput: 0 });
});

it("ignores a null image price", () => {
	expect(
		openRouterImageCost({ prompt: "0.000001", completion: "0.000002", image_output: null as unknown as string }),
	).toEqual({
		input: 1,
		output: 2,
		cacheRead: 0,
		cacheWrite: 0,
	});
});

it("charges streamed text and preserves Unicode and earlier event snapshots", async () => {
	const faux = fauxProvider({
		tokenSize: { min: 1, max: 1 },
		models: [{ id: "priced", cost: { input: 1000, output: 2000, cacheRead: 100, cacheWrite: 500 } }],
	});
	faux.setResponses([fauxAssistantMessage("abc😀def")]);
	const events: Array<{ type: string; delta?: string; partialText?: string }> = [];
	const s = faux.provider.stream(
		faux.getModel(),
		normalizeContext({ messages: [{ role: "user", content: "hello world", timestamp: 1 }] }),
	);
	for await (const ev of s) {
		events.push({
			type: ev.type,
			...("delta" in ev ? { delta: ev.delta } : {}),
			...("partial" in ev && ev.partial.content[0]?.type === "text"
				? { partialText: ev.partial.content[0].text }
				: {}),
		});
	}
	const finalMsg = await s.result();
	expect(finalMsg.usage.cost.total).toBeGreaterThan(0);
	expect(events.find((e) => e.type === "text_start")?.partialText).toBe("");
	for (const ev of events) {
		if (ev.delta !== undefined) expect(ev.delta.isWellFormed()).toBe(true);
	}
});
