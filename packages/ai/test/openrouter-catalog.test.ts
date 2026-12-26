import { afterEach, expect, expectTypeOf, it, vi } from "vitest";
import { fetchCatalog } from "../catalog/sources.ts";
import { personalizeOpenRouterCatalog } from "../src/providers/openrouter.ts";
import type { OpenRouterModel, OpenRouterPricing } from "../src/providers/openrouter-catalog.ts";
import type { ClassifierModel, Model } from "../src/types.ts";
import type { RefreshModelsContext } from "../src/model-registry.ts";

afterEach(() => vi.restoreAllMocks());

const chat: Model<"openai-completions"> = {
	id: "listed",
	name: "Listed",
	api: "openai-completions",
	provider: "openrouter",
	baseUrl: "https://example.test",
	reasoning: false,
	input: ["text"],
	cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 },
	contextWindow: 200000,
	maxTokens: 50000,
};
const context: RefreshModelsContext = {
	credential: { type: "api_key", key: "fixture" },
	publish: async () => true,
	allowNetwork: true,
	signal: new AbortController().signal,
};

it("keeps account lookups offline when the caller forbids network use or cancels", async () => {
	const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ data: [] }));
	const catalog = [chat];
	expect(
		await personalizeOpenRouterCatalog(catalog, {
			...context,
			allowNetwork: false,
			publish: async () => {
				throw new Error("No account publication while offline");
			},
			get credential(): never {
				throw new Error("No credential access while offline");
			},
		}),
	).toBe(catalog);
	const reason = new Error("account was removed");
	await expect(personalizeOpenRouterCatalog(catalog, { ...context, signal: AbortSignal.abort(reason) })).rejects.toBe(
		reason,
	);
	expect(fetch).not.toHaveBeenCalled();
});

it("only accepts a result for the requested account and a live operation", async () => {
	const controller = new AbortController();
	const reason = new Error("selected account changed");
	const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		controller.abort(reason);
		return Response.json({ data: [] });
	});
	await expect(personalizeOpenRouterCatalog([chat], { ...context, signal: controller.signal })).rejects.toBe(reason);
	expect(fetch).toHaveBeenCalledWith(
		"https://openrouter.ai/api/v1/models/user",
		expect.objectContaining({ redirect: "error" }),
	);
});

it("cancels an unconfirmed catalog response when the account changes just after headers arrive", async () => {
	const controller = new AbortController();
	const reason = new Error("Account changed");
	const cancel = vi.fn();
	vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new ReadableStream({ cancel }), { status: 403 }));
	const pending = personalizeOpenRouterCatalog([chat], { ...context, signal: controller.signal });
	queueMicrotask(() => controller.abort(reason));
	await expect(pending).rejects.toBe(reason);
	expect(cancel).toHaveBeenCalledOnce();
});

it("preserves token pricing tiers and excludes time-dependent offers from fixed model costs", async () => {
	vi.spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({
			data: [
				{
					id: chat.id,
					pricing: {
						prompt: "0.000001",
						completion: "0.000002",
						overrides: [
							{ min_prompt_tokens: 100, prompt: "0.000004" },
							{ min_prompt_tokens: 200, completion: "0.000008" },
							{ min_prompt_tokens: 300, utc_start: 0, prompt: "0.000009" },
						],
					},
				},
			],
		}),
	);
	const selected = await personalizeOpenRouterCatalog([chat], context);
	expect(selected[0]?.cost).toEqual({
		input: 1,
		output: 2,
		cacheRead: 0,
		cacheWrite: 0,
		tiers: [
			{ inputTokensAbove: 100, input: 4, output: 2, cacheRead: 0, cacheWrite: 0 },
			{ inputTokensAbove: 200, input: 1, output: 8, cacheRead: 0, cacheWrite: 0 },
		],
	});
	expect(chat.cost).toEqual({ input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 });
});

it.each([undefined, { type: "api_key", key: "" } satisfies RefreshModelsContext["credential"]])(
	"a missing selected key preserves the catalog without making a request: %j",
	async (credential) => {
		const fetch = vi.spyOn(globalThis, "fetch");
		const catalog = [chat];
		const { credential: _stored, ...base } = context;
		expect(
			await personalizeOpenRouterCatalog(catalog, { ...base, ...(credential !== undefined && { credential }) }),
		).toBe(catalog);
		expect(fetch).not.toHaveBeenCalled();
	},
);

it.each([401, 403, 404])(
	"HTTP %i preserves the baseline catalog when personalized access is unavailable",
	async (status) => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("Unavailable", { status }));
		const catalog = [chat];
		expect(await personalizeOpenRouterCatalog(catalog, context)).toBe(catalog);
	},
);

it.each([null, false, {}, { data: null }, { data: {} }])(
	"a malformed personalized catalog %j reports a response error",
	async (body) => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(body));
		await expect(personalizeOpenRouterCatalog([chat], context)).rejects.toThrow(
			"Invalid OpenRouter model list response",
		);
	},
);

it("a server failure is reported without replacing the baseline catalog", async () => {
	vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("Unavailable", { status: 503 }));
	await expect(personalizeOpenRouterCatalog([chat], context)).rejects.toThrow(
		"OpenRouter model list request failed: 503",
	);
	expect(chat.contextWindow).toBe(200000);
});

it("personalization filters only chat models and ignores malformed list entries", async () => {
	const classifier: ClassifierModel<"llama-cpp-classify"> = {
		type: "classifier",
		api: "llama-cpp-classify",
		provider: "openrouter",
		id: "classifier",
		name: "Classifier",
		baseUrl: chat.baseUrl,
		input: ["text"],
		cost: chat.cost,
		contextWindow: 4096,
	};
	const catalog = [chat, { ...chat, id: "hidden" }, classifier];
	const requested: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
		requested.push(String(url));
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer fixture");
		expect(init?.signal?.aborted).toBe(false);
		return Response.json({
			data: [
				null,
				false,
				{},
				{ id: 4 },
				{
					id: "listed",
					context_length: 64000,
					top_provider: { context_length: 32000, max_completion_tokens: 2000 },
				},
			],
		});
	});
	expect(await personalizeOpenRouterCatalog(catalog, { ...context, baseUrl: "https://gateway.test/v1///" })).toEqual([
		{ ...chat, contextWindow: 32000, maxTokens: 2000 },
		classifier,
	]);
	expect(requested).toEqual(["https://gateway.test/v1/models/user"]);
	expect(catalog).toEqual([chat, { ...chat, id: "hidden" }, classifier]);
});

it.each(["api_key", "oauth"] as const)("uses a consistent %s credential snapshot during each lookup", async (type) => {
	let reads = 0;
	let authorization: string | null = null;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
		authorization = new Headers(init?.headers).get("authorization");
		return Response.json({ data: [] });
	});
	const context: RefreshModelsContext = {
		get credential() {
			const key = ++reads === 1 ? "initial" : "selected";
			return type === "api_key" ? { type, key } : { type, access: key, refresh: "refresh", expires: 0 };
		},
		allowNetwork: true,
		publish: async () => true,
		signal: new AbortController().signal,
	};
	await personalizeOpenRouterCatalog([], context);
	expect(authorization).toBe("Bearer initial");
});

it("exports the optional model limits and pricing contract", () => {
	expectTypeOf<OpenRouterModel>().toEqualTypeOf<{
		id: string;
		context_length?: number | null;
		top_provider?: { context_length?: number | null; max_completion_tokens?: number | null };
		pricing?: OpenRouterPricing;
	}>();
	expectTypeOf<OpenRouterPricing["overrides"]>().toEqualTypeOf<
		| {
				min_prompt_tokens?: number;
				utc_start?: number;
				utc_end?: number;
				utc_days?: string[];
				prompt?: string;
				completion?: string;
				input_cache_read?: string;
				input_cache_write?: string;
		  }[]
		| undefined
	>();
});

it("generates a catalog without discarding models with nullable pricing metadata", async () => {
	vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
		if (String(url).startsWith("https://openrouter.ai/"))
			return Response.json({
				data: [
					{
						id: "listed",
						name: "Listed",
						supported_parameters: ["tools"],
						pricing: { prompt: "0.000003", overrides: [{ min_prompt_tokens: 100, utc_start: null }] },
					},
				],
			});
		if (String(url).startsWith("https://models.dev/"))
			return Response.json({ "typesafe/jev-latest": { type: "decision", name: "Classifier" } });
		return Response.json({ data: [] });
	});
	const catalog = await fetchCatalog({}, false);
	expect(catalog.openrouter?.find((model) => model.id === "listed")?.cost).toEqual({
		input: 3,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
	});
});

it.each([
	{ fields: { top_provider: null }, cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 } },
	{ fields: { pricing: null }, cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 } },
	{
		fields: { pricing: { prompt: "0.000003", overrides: null } },
		cost: { input: 3, output: 0, cacheRead: 0, cacheWrite: 0 },
	},
	{
		fields: { pricing: { prompt: "0.000003", overrides: [{ min_prompt_tokens: 100, utc_start: null }] } },
		cost: { input: 3, output: 0, cacheRead: 0, cacheWrite: 0 },
	},
])("keeps catalog models with nullable optional metadata $fields", async ({ fields, cost }) => {
	const model: Model<"openai-completions"> = {
		id: "listed",
		name: "Listed",
		api: "openai-completions",
		provider: "openrouter",
		baseUrl: "https://example.test",
		reasoning: false,
		input: ["text"],
		cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 },
		contextWindow: 200000,
		maxTokens: 50000,
	};
	vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ data: [{ id: "listed", ...fields }] }));
	const models = await personalizeOpenRouterCatalog([model], context);
	expect(models).toStrictEqual([{ ...model, cost }]);
});

it("keeps valid limits when a provider returns malformed optional metadata", async () => {
	vi.spyOn(globalThis, "fetch").mockResolvedValue(
		Response.json({
			data: [
				{
					id: chat.id,
					context_length: 4096,
					top_provider: { context_length: "unlimited", max_completion_tokens: -1 },
					pricing: "unknown",
				},
			],
		}),
	);
	expect(await personalizeOpenRouterCatalog([chat], context)).toEqual([{ ...chat, contextWindow: 4096 }]);
});

it("cancels a stalled model list body when the account changes", async () => {
	const controller = new AbortController();
	const reading = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let cancelled = 0;
	const body = new ReadableStream<Uint8Array>(
		{
			pull() {
				reading.resolve();
			},
			cancel() {
				cancelled++;
				return release.promise;
			},
		},
		{ highWaterMark: 0 },
	);
	vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(body));
	const pending = personalizeOpenRouterCatalog([chat], { ...context, signal: controller.signal }).catch(
		(error: unknown) => error,
	);
	await reading.promise;
	const reason = new Error("Account changed");
	controller.abort(reason);
	try {
		expect(await Promise.race([pending, new Promise<void>((resolve) => setImmediate(resolve))])).toBe(reason);
		expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
	} finally {
		release.resolve();
	}
});
