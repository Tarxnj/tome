import type { ModelCost, ModelCostRates, ModelCostTier } from "../types.ts";
import { isUsageNumber } from "../internal/usage.ts";

export interface OpenRouterPricing {
	prompt?: string;
	completion?: string;
	image_output?: string;
	input_cache_read?: string;
	input_cache_write?: string;
	overrides?: OpenRouterPricingOverride[];
}
export interface OpenRouterPricingOverride {
	min_prompt_tokens?: number;
	utc_start?: number;
	utc_end?: number;
	utc_days?: string[];
	prompt?: string;
	completion?: string;
	input_cache_read?: string;
	input_cache_write?: string;
}
export interface OpenRouterModel {
	id: string;
	context_length?: number | null;
	top_provider?: { context_length?: number | null; max_completion_tokens?: number | null };
	pricing?: OpenRouterPricing;
}

function rate(value: string | undefined, fallback: number): number {
	if (typeof value !== "string" || !value.trim()) return fallback;
	const scaled = Number(value) * 1_000_000;
	return isUsageNumber(scaled) ? Number(scaled.toFixed(6)) : fallback;
}
function costs(pricing: OpenRouterPricing | undefined, fallback: ModelCostRates): ModelCostRates {
	return {
		input: rate(pricing?.prompt, fallback.input),
		output: rate(pricing?.completion, fallback.output),
		cacheRead: rate(pricing?.input_cache_read, fallback.cacheRead),
		cacheWrite: rate(pricing?.input_cache_write, fallback.cacheWrite),
	};
}
export function openRouterCost(pricing: OpenRouterPricing | undefined): ModelCost {
	const base = costs(pricing, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	const tiers: ModelCostTier[] = [];
	const overrides = Array.isArray(pricing?.overrides) ? pricing.overrides : [];
	for (const row of overrides) {
		if (
			row &&
			typeof row.min_prompt_tokens === "number" &&
			Number.isFinite(row.min_prompt_tokens) &&
			row.utc_start === undefined &&
			row.utc_end === undefined &&
			row.utc_days === undefined
		)
			tiers.push({ inputTokensAbove: row.min_prompt_tokens, ...costs(row, base) });
	}
	return tiers.length ? { ...base, tiers } : base;
}

export function openRouterImageCost(pricing: OpenRouterPricing | undefined): ModelCost {
	const cost = openRouterCost(pricing);
	return pricing?.image_output == null ? cost : { ...cost, imageOutput: rate(pricing.image_output, cost.output) };
}
