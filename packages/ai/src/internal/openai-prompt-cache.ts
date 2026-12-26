import { clampOpenAIPromptCacheKey } from "../api/openai/prompt-cache.ts";
import type { CacheRetention, OpenAIResponsesCompat, SamplingParams } from "../types.ts";

export function limitPromptCacheOverride(
	sampling: SamplingParams,
	retention: CacheRetention | undefined,
	mode: OpenAIResponsesCompat["promptCacheKeyMode"],
): void {
	if (retention === "none" || mode === "disabled") delete sampling.prompt_cache_key;
	else if (typeof sampling.prompt_cache_key === "string")
		sampling.prompt_cache_key = clampOpenAIPromptCacheKey(sampling.prompt_cache_key);
}
