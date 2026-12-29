import { isOpenRouterModel } from "../../utils/openrouter-cost.ts";
import { sdkFetch } from "../../internal/stream-cleanup.ts";
import OpenAI from "openai";
import { clientKey } from "../../internal/openai-client-key.ts";
import type { ResponseCreateParamsStreaming } from "openai/resources/responses/responses.js";
import { clampThinkingLevel } from "../../internal/thinking.ts";
import type {
	Model,
	OpenAIResponsesCompat,
	ProviderHeaders,
	SimpleStreamOptions,
	StreamFunction,
	TranscriptContext,
	Usage,
} from "../../types.ts";
import { getProviderEnvValue } from "../../utils/provider-env.ts";
import { getDeclaredTools, resolveTranscript } from "../../utils/transcript.ts";
import { getIdentityHeaders } from "../../utils/client-identity.ts";
import { createGrammarToolInputProperties } from "../shared/constrained-sampling.ts";
import { buildCopilotDynamicHeaders, hasCopilotVisionInput } from "../github-copilot/headers.ts";
import { clampOpenAIPromptCacheKey } from "./prompt-cache.ts";
import { payloadSlots, prepareResponsesPrompt } from "./responses-codec.ts";
import type { OpenAIResponsesOptions } from "../shared/options.ts";
import {
	applyResponseReasoning,
	applyResponseTier,
	createResponsesRequest,
	requestedEffort,
} from "./responses-request.ts";
import { buildBaseOptions } from "../shared/simple-options.ts";

export type { OpenAIResponsesOptions } from "../shared/options.ts";

const toolProviders = new Set(["openai", "openai-codex", "opencode"]);
function subscriptionToken(model: Model<"openai-responses">, key: string | undefined): boolean {
	return (
		model.provider === "openai" &&
		model.baseUrl === "https://api.openai.com/v1" &&
		key !== undefined &&
		!key.startsWith("sk-")
	);
}
function compatibility(model: Model<"openai-responses">): Required<OpenAIResponsesCompat> {
	return {
		promptCacheKeyMode: model.compat?.promptCacheKeyMode ?? "auto",
		supportsDeveloperRole: model.compat?.supportsDeveloperRole ?? true,
		supportsMidConvoSystemMessages: model.compat?.supportsMidConvoSystemMessages ?? false,
		sessionAffinityFormat:
			model.compat?.sessionAffinityFormat ?? (isOpenRouterModel(model) ? "openrouter" : "openai"),
		supportsLongCacheRetention: model.compat?.supportsLongCacheRetention ?? true,
		supportsStrictMode: model.compat?.supportsStrictMode ?? false,
		supportsOpenAIGrammarTools: model.compat?.supportsOpenAIGrammarTools ?? false,
		supportsAdditionalTools: model.compat?.supportsAdditionalTools ?? false,
		supportsToolSearch: model.compat?.supportsToolSearch ?? false,
		supportsExplicitPromptCacheMode: model.compat?.supportsExplicitPromptCacheMode ?? false,
		supportsMaxOutputTokens: model.compat?.supportsMaxOutputTokens ?? true,
		supportsMidConvoEffort: model.compat?.supportsMidConvoEffort ?? false,
	};
}
function request(
	model: Model<"openai-responses">,
	transcript: TranscriptContext,
	options: OpenAIResponsesOptions,
	compat: Required<OpenAIResponsesCompat>,
	grammar: ReadonlyMap<string, string>,
	configurationUpdateEffort: string | undefined,
): ResponseCreateParamsStreaming {
	const retention =
		options.cacheRetention ??
		(getProviderEnvValue("TOME_CACHE_RETENTION", options.env) === "long" ? "long" : "short");
	const toolOptions = {
		supportsStrictMode: compat.supportsStrictMode,
		supportsOpenAIGrammarTools: compat.supportsOpenAIGrammarTools,
	};
	const { input, requestTools } = prepareResponsesPrompt(model, transcript, toolProviders, {
		grammarToolInputProperties: grammar,
		supportsMidConvoSystemMessages: compat.supportsMidConvoSystemMessages,
		supportsAdditionalTools: compat.supportsAdditionalTools,
		supportsToolSearch: compat.supportsToolSearch,
		toolOptions,
		configurationUpdateEffort,
	});
	const params: ResponseCreateParamsStreaming = {
		model: model.id,
		input,
		stream: true,
		...payloadSlots("prompt_cache_key", "prompt_cache_retention", "prompt_cache_options"),
		store: false,
	};
	const cacheKey = clampOpenAIPromptCacheKey(options.sessionId);
	if (retention !== "none" && compat.promptCacheKeyMode !== "disabled" && cacheKey !== undefined)
		params.prompt_cache_key = cacheKey;
	if (compat.supportsExplicitPromptCacheMode && retention === "none")
		params.prompt_cache_options = { mode: "explicit" };
	else if (retention === "long" && compat.supportsLongCacheRetention) {
		if (compat.supportsExplicitPromptCacheMode) params.prompt_cache_options = { ttl: "30m" };
		else params.prompt_cache_retention = "24h";
	}
	if (options.maxTokens && compat.supportsMaxOutputTokens) params.max_output_tokens = Math.max(16, options.maxTokens);
	if (options.temperature !== undefined) params.temperature = options.temperature;
	if (options.serviceTier !== undefined) params.service_tier = options.serviceTier;
	if (requestTools.length) params.tools = requestTools;
	if (options.toolChoice !== undefined) params.tool_choice = options.toolChoice;
	applyResponseReasoning(params, model, options, configurationUpdateEffort);
	if (subscriptionToken(model, options.apiKey)) {
		delete params.temperature;
		delete params.max_output_tokens;
		delete params.prompt_cache_retention;
		delete params.prompt_cache_options;
	}
	return params;
}
export const stream: StreamFunction<"openai-responses", OpenAIResponsesOptions> = (model, context, options = {}) => {
	const compat = compatibility(model);
	const transcript = resolveTranscript(context, compat.supportsMidConvoSystemMessages);
	const resolvedEffort = requestedEffort(model, options.reasoningEffort);
	const effort =
		compat.supportsMidConvoEffort && typeof resolvedEffort === "string" && !subscriptionToken(model, options.apiKey)
			? resolvedEffort
			: undefined;
	return createResponsesRequest({
		model,
		options,
		label: "OpenAI",
		...(effort !== undefined && { providerThinkingLevel: effort }),
		formatError: (message) =>
			message.includes("subscription_sharing_workplace_individual_usage_limit_exceeded")
				? `${message}\nYour ChatGPT workspace usage limit has been reached. Ask its admin to raise the limit at admin.openai.com → Workspace → Usage limits.`
				: message.includes("subscription_sharing_usage_limit_exceeded")
					? `${message}\nCheck your ChatGPT usage: https://chatgpt.com/settings/usage`
					: message,
		errorPrefix: `${model.provider === "openai" ? "OpenAI" : model.provider} API error`,
		prepare: () => {
			const apiKey = clientKey(model.provider, options);
			const headers: ProviderHeaders = { ...getIdentityHeaders(model, options.identity), ...model.headers };
			if (model.provider === "github-copilot")
				Object.assign(
					headers,
					buildCopilotDynamicHeaders({
						messages: transcript.messages,
						hasImages: hasCopilotVisionInput(transcript.messages),
					}),
				);
			const session = options.cacheRetention === "none" ? undefined : options.sessionId;
			if (session) {
				if (compat.sessionAffinityFormat === "openrouter") headers["x-session-id"] = session;
				else {
					if (compat.sessionAffinityFormat === "openai") headers["session-id"] = session;
					headers["x-client-request-id"] = session;
				}
			}
			Object.assign(headers, options.headers);
			const client = new OpenAI({
				apiKey,
				baseURL: model.baseUrl,
				dangerouslyAllowBrowser: true,
				fetch: sdkFetch(options.fetch),
				defaultHeaders: headers,
			});
			const grammar = createGrammarToolInputProperties(
				getDeclaredTools(transcript.messages),
				compat.supportsOpenAIGrammarTools,
			);
			return {
				client,
				body: request(model, transcript, options, compat, grammar, effort),
				get parsing() {
					return {
						grammarToolInputProperties: grammar,
						serviceTier: options.serviceTier,
						applyServiceTierPricing: (usage: Usage, tier: ResponseCreateParamsStreaming["service_tier"]) =>
							applyResponseTier(usage, tier === "fast" ? "priority" : tier, model.id),
					};
				},
			};
		},
	});
};

export const streamSimple: StreamFunction<"openai-responses", SimpleStreamOptions> = (model, context, options) => {
	clientKey(model.provider, options);
	const base = buildBaseOptions(model, context, options, options?.apiKey);
	const level = options?.reasoning ? clampThinkingLevel(model, options.reasoning) : undefined;
	return stream(model, context, {
		...base,
		...(level !== undefined && level !== "off" && { reasoningEffort: level }),
	});
};
