import { isRecord } from "./is-record.ts";
import { calculateCost, isTokenCount, tokenCount, usageFromTokens, type TokenCounts } from "./usage.ts";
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

export function responsesUsage(value: unknown): Usage | undefined {
	if (!isRecord(value)) return;
	const input = isRecord(value.input_tokens_details) ? value.input_tokens_details : undefined;
	const output = isRecord(value.output_tokens_details) ? value.output_tokens_details : undefined;
	const read = tokenCount(input?.cached_tokens);
	const rawWrite = input?.cache_write_tokens;
	const write = tokenCount(typeof rawWrite === "string" && /^\d+$/.test(rawWrite) ? Number(rawWrite) : rawWrite);
	return usageFromTokens(
		{
			input: Math.max(0, tokenCount(value.input_tokens) - read - write),
			output: tokenCount(value.output_tokens),
			cacheRead: read,
			cacheWrite: write,
			reasoning: tokenCount(output?.reasoning_tokens),
		},
		value.total_tokens,
	);
}
