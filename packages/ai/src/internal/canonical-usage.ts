import { calculateCost } from "../model-registry.ts";
import type { AnyModel, Usage } from "../types.ts";
import { isRecord } from "./is-record.ts";
import { isTokenCount, isUsageNumber, tokenCount, usageFromTokens } from "./usage.ts";

function amount(value: unknown): number {
	return isUsageNumber(value) ? value : 0;
}

export function parseCanonicalUsage(value: unknown, model: AnyModel): Usage | undefined {
	if (!isRecord(value)) return;
	const cost = isRecord(value.cost) ? value.cost : undefined;
	const reported = cost && isUsageNumber(cost.total);
	if (
		!reported &&
		![value.input, value.output, value.cacheRead, value.cacheWrite, value.totalTokens].some(isTokenCount)
	)
		return;
	const result = usageFromTokens(
		{
			input: tokenCount(value.input),
			output: tokenCount(value.output),
			cacheRead: tokenCount(value.cacheRead),
			cacheWrite: tokenCount(value.cacheWrite),
		},
		value.totalTokens,
	);
	for (const field of ["reasoning", "imageOutput"] as const) {
		const count = value[field];
		if (isTokenCount(count)) result[field] = count;
	}
	if (isTokenCount(value.cacheWrite1h)) result.cacheWrite1h = Math.min(result.cacheWrite, value.cacheWrite1h);
	if (reported) {
		result.cost = {
			input: amount(cost.input),
			output: amount(cost.output),
			cacheRead: amount(cost.cacheRead),
			cacheWrite: amount(cost.cacheWrite),
			total: amount(cost.total),
			...(typeof cost.totalFromProvider === "boolean" ? { totalFromProvider: cost.totalFromProvider } : {}),
		};
	} else if (result.totalTokens) calculateCost(model, result);
	return result;
}
