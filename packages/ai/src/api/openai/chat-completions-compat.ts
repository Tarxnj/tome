import { endpointHost, matchesDomain } from "../../internal/endpoint-host.ts";
import type { Model, OpenAICompletionsCompat } from "../../types.ts";

type OptionalControls =
	| "cacheControlFormat"
	| "promptCacheKeyMode"
	| "thinkingTokenBudgetField"
	| "vllmPriority"
	| "supportsThinkingTokenBudget"
	| "supportsMidConvoSystemMessages"
	| "supportsMidConvoToolAdditions";
export type CompletionsCompat = Required<Omit<OpenAICompletionsCompat, OptionalControls>> &
	Pick<OpenAICompletionsCompat, OptionalControls>;

export function completionsCompat(model: Model<"openai-completions">): CompletionsCompat {
	const { provider } = model;
	const host = endpointHost(model.baseUrl);
	const zai = ["zai", "zai-coding-cn"].includes(provider) || host === "api.z.ai" || host === "open.bigmodel.cn";
	const together = provider === "together" || host === "api.together.ai" || host === "api.together.xyz";
	const moonshot =
		["moonshotai", "moonshotai-cn"].includes(provider) || host === "api.moonshot.ai" || host === "api.moonshot.cn";
	const router = provider === "openrouter" || matchesDomain(host, "openrouter.ai");
	const workers = provider === "cloudflare-workers-ai" || host === "api.cloudflare.com";
	const gateway = provider === "cloudflare-ai-gateway" || host === "gateway.ai.cloudflare.com";
	const nvidia = provider === "nvidia" || host === "integrate.api.nvidia.com";
	const ling = provider === "ant-ling" || host === "api.ant-ling.com";
	const cerebras = provider === "cerebras" || matchesDomain(host, "cerebras.ai");
	const deepseek = provider === "deepseek" || matchesDomain(host, "deepseek.com");
	const xai = provider === "xai" || host === "api.x.ai";
	const chutes = matchesDomain(host, "chutes.ai");
	const custom =
		nvidia ||
		cerebras ||
		xai ||
		together ||
		chutes ||
		deepseek ||
		zai ||
		moonshot ||
		provider === "opencode" ||
		matchesDomain(host, "opencode.ai") ||
		workers ||
		gateway ||
		ling;
	const defaults: CompletionsCompat = {
		supportsStore: !custom,
		supportsDeveloperRole: provider === "openai" || host === "api.openai.com",
		supportsReasoningEffort: !(xai || zai || moonshot || together || gateway || nvidia || ling),
		supportsUsageInStreaming: true,
		supportsFinishReason: true,
		maxTokensField:
			chutes || deepseek || moonshot || gateway || together || nvidia || ling || zai
				? "max_tokens"
				: "max_completion_tokens",
		requiresToolResultName: false,
		requiresAssistantAfterToolResult: false,
		requiresNonNullAssistantContent: false,
		requiresToolsWithToolHistory: false,
		requiresThinkingAsText: false,
		requiresReasoningContentOnAssistantMessages: deepseek,
		thinkingFormat:
			deepseek || ling ? "deepseek" : zai ? "zai" : together ? "together" : router ? "openrouter" : "openai",
		openRouterRouting: {},
		vercelGatewayRouting: {},
		chatTemplateKwargs: {},
		chatTemplateArgs: {},
		zaiToolStream: false,
		supportsThinkingTokenBudget: false,
		supportsStrictMode: false,
		supportsOpenAIGrammarTools: false,
		supportsMidConvoSystemMessages: false,
		supportsMidConvoToolAdditions: false,
		...(provider === "openrouter" && model.id.startsWith("anthropic/") && { cacheControlFormat: "anthropic" }),
		sendSessionAffinityHeaders: router,
		sessionAffinityFormat: router ? "openrouter" : "openai",
		supportsLongCacheRetention: !(together || workers || gateway || nvidia || ling),
	};
	const overrides = model.compat;
	if (!overrides) return defaults;
	const resolved: CompletionsCompat = { ...defaults };
	function apply<K extends keyof CompletionsCompat>(key: K) {
		const override = overrides?.[key];
		if (override != null) Reflect.set(resolved, key, override);
	}
	// Providers may implement these controls as getters on their prototype.
	for (const key of Object.keys(defaults) as (keyof CompletionsCompat)[]) apply(key);
	apply("promptCacheKeyMode");
	apply("thinkingTokenBudgetField");
	apply("vllmPriority");
	if (defaults.cacheControlFormat === undefined) apply("cacheControlFormat");
	if (resolved.thinkingFormat === "ant-ling") resolved.thinkingFormat = "deepseek";
	return resolved;
}
