import { calculateCost, isTokenCount, tokenCount, usageFromTokens } from "../../internal/usage.ts";
import { isRecord } from "../../internal/is-record.ts";
import type { ClassifierApi, ClassifierModel, ClassifierOptions, Usage } from "../../types.ts";
import { requestProviderJson } from "../../internal/provider-json-request.ts";
export interface ClassifierHttpError extends Error {
	status: number | undefined;
	headers: Headers | undefined;
	body: string;
}
export { isRecord };
export function requiredNumber(label: string, value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} returned an invalid ${field}`);
	return value;
}
export async function postClassifierRequest(
	label: string,
	url: URL,
	model: ClassifierModel<ClassifierApi>,
	body: unknown,
	options: ClassifierOptions | undefined,
	noRetryStatuses?: readonly number[],
): Promise<unknown> {
	if (!options?.apiKey) throw new Error(`No API key for provider: ${model.provider}`);
	return requestProviderJson({
		label,
		url,
		model,
		body,
		options,
		apiKey: options.apiKey,
		...(noRetryStatuses !== undefined && { noRetryStatuses }),
		observe: true,
	});
}
export function parseClassifierUsage(value: unknown, model: ClassifierModel<ClassifierApi>): Usage | undefined {
	if (!isRecord(value) || ![value.input_tokens, value.output_tokens, value.total_tokens].some(isTokenCount)) return;
	const totalInput = tokenCount(value.input_tokens),
		output = tokenCount(value.output_tokens);
	const cached = isRecord(value.input_tokens_details) ? value.input_tokens_details : undefined;
	const reasoning = isRecord(value.output_tokens_details) ? value.output_tokens_details.reasoning_tokens : undefined;
	const cacheRead = Math.min(totalInput, tokenCount(cached?.cached_tokens));
	const cacheWrite = Math.min(totalInput - cacheRead, tokenCount(cached?.cache_write_tokens));
	const usage = usageFromTokens(
		{
			input: totalInput - cacheRead - cacheWrite,
			output,
			...(isTokenCount(reasoning) && { reasoning: Math.min(output, reasoning) }),
			cacheRead,
			cacheWrite,
		},
		value.total_tokens,
	);
	calculateCost(model, usage);
	return usage;
}
