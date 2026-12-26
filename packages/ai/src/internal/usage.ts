import type { Usage } from "../types.ts";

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
