import { isTokenCount, tokenCount, usageFromTokens, type TokenCounts } from "./usage.ts";
import { calculateCost } from "../model-registry.ts";
import type { AnyModel, Usage } from "../types.ts";

export function streamCounters(input: unknown, output: unknown) {
	const complete = isTokenCount(input) && isTokenCount(output);
	function count(value: unknown, previous = 0): number {
		if (isTokenCount(value)) return value;
		return complete && value === undefined ? 0 : previous;
	}
	return { complete, count };
}

export function streamUsage(model: AnyModel, previous: Usage, counts: TokenCounts, reportedTotal?: unknown): Usage {
	const total = tokenCount(reportedTotal);
	if (
		(!total || total === previous.totalTokens) &&
		counts.input === previous.input &&
		counts.output === previous.output &&
		counts.cacheRead === previous.cacheRead &&
		counts.cacheWrite === previous.cacheWrite &&
		counts.cacheWrite1h === previous.cacheWrite1h &&
		counts.reasoning === previous.reasoning &&
		counts.imageOutput === previous.imageOutput
	)
		return previous;
	const usage = usageFromTokens(counts, total);
	calculateCost(model, usage);
	return usage;
}
