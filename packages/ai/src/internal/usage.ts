import type { AnyModel, ModelCostRates, Usage } from "../types.ts";

export function isUsageNumber(value: unknown): value is number {
	// Fractional charges are valid. Extreme finite values can overflow when repeated bills are added.
	return typeof value === "number" && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

export function isTokenCount(value: unknown): value is number {
	return isUsageNumber(value) && Number.isSafeInteger(value);
}

export function tokenCount(value: unknown): number {
	return isTokenCount(value) ? value : 0;
}

export function checkedTokenTotal(total: number): number {
	if (!isTokenCount(total)) throw new RangeError("Token total exceeds the safe integer range");
	return total;
}

export type TokenCounts = Omit<Usage, "cost" | "totalTokens">;

export function inputTokens(usage: TokenCounts): number {
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

export function usageFromTokens(counts: TokenCounts, reportedTotal?: unknown): Usage {
	return {
		...counts,
		totalTokens: tokenCount(reportedTotal) || checkedTokenTotal(inputTokens(counts) + counts.output),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

export function calculateCost(model: AnyModel, usage: Usage): Usage["cost"] {
	let rates: ModelCostRates = model.cost,
		threshold = -Infinity;
	const tokens = inputTokens(usage);
	for (const tier of model.cost.tiers ?? [])
		if (tokens > tier.inputTokensAbove && tier.inputTokensAbove > threshold) {
			rates = tier;
			threshold = tier.inputTokensAbove;
		}
	usage.cost.input = (rates.input / 1_000_000) * usage.input;
	const imageRate = model.cost.imageOutput;
	const imageTokens = imageRate === undefined ? 0 : Math.min(usage.output, usage.imageOutput ?? usage.output);
	usage.cost.output = (rates.output * (usage.output - imageTokens) + (imageRate ?? 0) * imageTokens) / 1_000_000;
	usage.cost.cacheRead = (rates.cacheRead / 1_000_000) * usage.cacheRead;
	const long = Math.max(0, Math.min(usage.cacheWrite, usage.cacheWrite1h ?? 0));
	usage.cost.cacheWrite = (rates.cacheWrite * (usage.cacheWrite - long) + rates.input * 2 * long) / 1_000_000;
	usage.cost.total = usage.cost.input + usage.cost.output + usage.cost.cacheRead + usage.cost.cacheWrite;
	usage.cost.totalFromProvider = false;
	return usage.cost;
}
