import { isTokenCount, isUsageNumber, tokenCount, usageFromTokens } from "../../internal/usage.ts";
import type {
	AssistantImages,
	ImageApi,
	ImageContent,
	ImageModel,
	ImagesContext,
	ImagesOptions,
	Usage,
} from "../../types.ts";
import { assertImageInputSupported } from "../../internal/image-input.ts";
import { calculateCost } from "../../model-registry.ts";
import { requestProviderJson } from "../../internal/provider-json-request.ts";
import { formatProviderError, normalizeProviderError } from "../../utils/error-body.ts";
import { applyOpenRouterReportedCost } from "../../utils/openrouter-cost.ts";
import { isRecord } from "../../internal/is-record.ts";

export function imageError(result: AssistantImages, message: string): void {
	result.stopReason = "error";
	result.errorMessage = message;
}
export function responseError(value: unknown): string | undefined {
	if (!isRecord(value)) return undefined;
	if (typeof value.message === "string" && value.message.trim()) return value.message.trim();
	const code = typeof value.code === "string" || typeof value.code === "number" ? String(value.code).trim() : "";
	return code ? `Provider error (${code})` : undefined;
}
export function inlineImage(url: string): ImageContent | undefined {
	const parts = /^data:([^;,]+)(?:;[^;,]*)*;base64,([\s\S]+)$/i.exec(url);
	const mimeType = parts?.[1]?.trim();
	const data = parts?.[2]?.replace(/\s+/g, "");
	return mimeType && data ? { type: "image", mimeType, data } : undefined;
}
function imageUsage(value: unknown, model: ImageModel<ImageApi>, directCost: boolean): Usage | undefined {
	if (!isRecord(value)) return undefined;
	const prompt = isRecord(value.prompt_tokens_details) ? value.prompt_tokens_details : {};
	const completion = isRecord(value.completion_tokens_details) ? value.completion_tokens_details : {};
	const cacheWrite = tokenCount(prompt.cache_write_tokens),
		cached = tokenCount(prompt.cached_tokens);
	const cacheRead = cacheWrite > 0 ? Math.max(0, cached - cacheWrite) : cached;
	const input = Math.max(0, tokenCount(value.prompt_tokens) - cacheRead - cacheWrite),
		output = tokenCount(value.completion_tokens);
	const usage = usageFromTokens({
		input,
		output,
		cacheRead,
		cacheWrite,
		reasoning: tokenCount(completion.reasoning_tokens),
		...(isTokenCount(completion.image_tokens) ? { imageOutput: completion.image_tokens } : {}),
	});
	usage.totalTokens = Math.max(usage.totalTokens, tokenCount(value.total_tokens));
	calculateCost(model, usage);
	if (typeof value.is_byok === "boolean") applyOpenRouterReportedCost(usage, value);
	else if (directCost && isUsageNumber(value.cost)) {
		usage.cost.total = value.cost;
		usage.cost.totalFromProvider = true;
	}
	return usage;
}
export async function requestImages(
	model: ImageModel<ImageApi>,
	context: ImagesContext,
	options: ImagesOptions | undefined,
	endpoint: "images" | "chat/completions",
	payload: () => unknown,
	read: (body: Record<string, unknown>, result: AssistantImages) => void,
): Promise<AssistantImages> {
	const result: AssistantImages = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "stop",
		timestamp: Date.now(),
	};
	try {
		assertImageInputSupported(model, context);
		const body = payload();
		const { apiKey, fetch, identity, ...rest } = options ?? {};
		if (!apiKey) throw new Error(`No API key for provider: ${model.provider}`);
		const response = await requestProviderJson({
			label: "OpenRouter Images",
			url: new URL(endpoint, `${model.baseUrl.replace(/\/+$/u, "")}/`),
			model,
			body,
			options: { ...rest, apiKey, ...(fetch && { fetch }), ...(identity && { identity }) },
			observe: true,
		});
		if (!isRecord(response)) throw new Error("Provider returned an unexpected response");
		if (typeof response.id === "string" && response.id.length) result.responseId = response.id;
		const usage = imageUsage(response.usage, model, endpoint === "images");
		if (usage) result.usage = usage;
		read(response, result);
	} catch (error) {
		result.stopReason = options?.signal?.aborted ? "aborted" : "error";
		result.errorMessage = formatProviderError(normalizeProviderError(error));
	}
	return result;
}
