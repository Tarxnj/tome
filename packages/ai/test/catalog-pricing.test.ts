import { assert, expect, it } from "vitest";
import { buildModelsDevCatalog, parseModelsDev, type ModelsDevV2Model } from "../catalog/sources/models-dev.ts";
import type { ModelCost } from "../src/types.ts";
import { calculateCost } from "../src/model-registry.ts";

const base = { input: 2, output: 8, cacheRead: 0, cacheWrite: 0 };
const cases = [
	{
		name: "an output override without a price does not create a tier",
		cost: {
			text: {
				input: { price: 2 },
				output: { price: 8, overrides: [{ when: { context: { gt: 100 } } }] },
			},
		},
		expected: base,
	},
	{
		name: "an input cache override can create a tier without a token price",
		cost: {
			text: {
				input: { price: 2, overrides: [{ when: { context: { gt: 100 } }, cache: { read: 1 } }] },
				output: { price: 8 },
			},
		},
		expected: { ...base, tiers: [{ ...base, inputTokensAbove: 100, cacheRead: 1 }] },
	},
	...(["input", "output"] as const).map((kind) => ({
		name: `an empty ${kind} unit is not a token price`,
		cost: { text: { input: { price: 2 }, output: { price: 8 }, [kind]: { unit: "", price: 2 } } },
		expected: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	})),
	{
		name: "a zero output price is an explicit tier",
		cost: {
			text: {
				input: { price: 2 },
				output: { price: 8, overrides: [{ when: { context: { gte: 100 } }, price: 0 }] },
			},
		},
		expected: { ...base, tiers: [{ ...base, inputTokensAbove: 99, output: 0 }] },
	},
	{
		name: "a null strict threshold falls back to the inclusive threshold",
		cost: {
			text: {
				input: { price: 2, overrides: [{ when: { context: { gt: null, gte: 100 } }, price: 5 }] },
				output: { price: 8 },
			},
		},
		expected: { ...base, tiers: [{ ...base, inputTokensAbove: 99, input: 5 }] },
	},
] satisfies { name: string; cost: ModelsDevV2Model["cost"]; expected: ModelCost }[];

it.each(cases)("normalizes catalog pricing: $name", ({ cost, expected }) => {
	const model: ModelsDevV2Model = {
		id: "priced",
		name: "Priced model",
		type: "chat",
		modalities: { input: ["text"], output: ["text"] },
		capabilities: { tools: { supported: true }, reasoning: { supported: false } },
		api: { "chat-completions": { base_url: "https://catalog.invalid/v1" } },
		cost,
	};
	const source = parseModelsDev({ cerebras: { models: { priced: model } } });
	expect(buildModelsDevCatalog(source).models.map((entry) => entry.cost)).toEqual([expected]);
});

it.each([
	{ condition: { gt: 100 }, tokens: 99, rate: 2 },
	{ condition: { gt: 100 }, tokens: 100, rate: 2 },
	{ condition: { gt: 100 }, tokens: 101, rate: 5 },
	{ condition: { gte: 100 }, tokens: 99, rate: 2 },
	{ condition: { gte: 100 }, tokens: 100, rate: 5 },
	{ condition: { gte: 100 }, tokens: 101, rate: 5 },
	{ condition: { gt: null, gte: 100 }, tokens: 100, rate: 5 },
	{ condition: { gt: 100, gte: 99 }, tokens: 100, rate: 2 },
	{ condition: { gte: 0 }, tokens: 0, rate: 5 },
	{ condition: { gte: 0 }, tokens: 1, rate: 5 },
])("prices $tokens tokens using the exact source threshold $condition", ({ condition, tokens, rate }) => {
	const source = parseModelsDev({
		cerebras: {
			models: {
				priced: {
					id: "priced",
					name: "Priced model",
					type: "chat",
					modalities: { input: ["text"], output: ["text"] },
					capabilities: { tools: { supported: true }, reasoning: { supported: false } },
					api: { "chat-completions": { base_url: "https://catalog.invalid/v1" } },
					cost: {
						text: {
							input: { price: 2, overrides: [{ when: { context: condition }, price: 5 }] },
							output: { price: 8, overrides: [{ when: { context: condition }, price: 20 }] },
						},
					},
				},
			},
		},
	});
	const model = buildModelsDevCatalog(source).models[0];
	const usage = {
		input: tokens,
		output: 1,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: tokens + 1,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	assert(model);
	const cost = calculateCost(model, usage);
	expect(cost.input).toBeCloseTo((tokens * rate) / 1_000_000, 12);
	expect(cost.output).toBeCloseTo((rate === 5 ? 20 : 8) / 1_000_000, 12);
});
