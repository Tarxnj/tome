import { clampThinkingLevel } from "../../internal/thinking.ts";
import type {
	Api,
	Model,
	ModelThinkingLevel,
	SamplingParams,
	SimpleStreamOptions,
	StreamOptions,
	ThinkingBudgets,
	ThinkingLevel,
	TranscriptContext,
} from "../../types.ts";
import { estimateContextTokens } from "../../utils/token-estimates.ts";
export function clampMaxTokensToContext(model: Model<Api>, context: TranscriptContext, maxTokens: number): number {
	if (model.contextWindow <= 0) return Math.max(1, maxTokens);
	const input = estimateContextTokens(context).tokens;
	// Provider token counts can exceed our estimate; use the smaller margin when the answer would be crowded out.
	const margin = Math.min(4096, Math.ceil(model.contextWindow / 8));
	const fixedRoom = model.contextWindow - input - margin;
	const proportionalRoom = model.contextWindow - input - Math.max(margin, Math.ceil(input * 0.15));
	const room = proportionalRoom >= 32768 ? proportionalRoom : Math.min(32768, fixedRoom);
	return Math.min(maxTokens, Math.max(1, room));
}
export function resolveSamplingParams(
	model: Model<Api>,
	level: ModelThinkingLevel,
	requestParams?: SamplingParams,
): SamplingParams | undefined {
	const effectiveLevel = clampThinkingLevel(model, level);
	const selected = model.samplingParamsByThinkingLevel?.[effectiveLevel];
	return model.samplingParams || selected || requestParams
		? { ...model.samplingParams, ...selected, ...requestParams }
		: undefined;
}
type BaseOptions = StreamOptions & Pick<SimpleStreamOptions, "toolChoice">;
export function buildBaseOptions(
	model: Model<Api>,
	context: TranscriptContext,
	options?: SimpleStreamOptions,
	apiKey?: string,
): BaseOptions {
	const config = options ?? {};
	const samplingParams = resolveSamplingParams(model, config.reasoning ?? "off", config.samplingParams);
	const base: BaseOptions = {};
	function copy<K extends keyof BaseOptions>(key: K) {
		const value = config[key];
		if (value !== undefined) base[key] = value;
	}
	copy("temperature");
	if (samplingParams !== undefined) base.samplingParams = samplingParams;
	base.maxTokens = clampMaxTokensToContext(model, context, config.maxTokens ?? model.maxTokens);
	copy("signal");
	copy("telemetry");
	if (apiKey) base.apiKey = apiKey;
	else copy("apiKey");
	for (const key of [
		"fetch",
		"transport",
		"cacheRetention",
		"sessionId",
		"disableContinuation",
		"headers",
		"identity",
		"onPayload",
		"onResponse",
		"onProviderStreamEvent",
		"timeoutMs",
		"websocketConnectTimeoutMs",
		"maxRetries",
		"maxRetryDelayMs",
		"metadata",
		"env",
		"toolChoice",
	] as const)
		copy(key);
	return base;
}
export const MIN_ANSWER_TOKENS = 1024;
export const DEFAULT_THINKING_BUDGETS: Required<ThinkingBudgets> = {
	minimal: 1024,
	low: 2048,
	medium: 8192,
	high: 16384,
};
type BudgetLevel = Exclude<ThinkingLevel, "xhigh" | "max">;
export function clampReasoning(level: ThinkingLevel): BudgetLevel;
export function clampReasoning(level: ThinkingLevel | undefined): BudgetLevel | undefined;
export function clampReasoning(level: ThinkingLevel | undefined): BudgetLevel | undefined {
	return level === "xhigh" || level === "max" ? "high" : level;
}
export function thinkingBudgetForLevel(level: ThinkingLevel, customBudgets?: ThinkingBudgets): number {
	const clamped = clampReasoning(level);
	return customBudgets?.[clamped] ?? DEFAULT_THINKING_BUDGETS[clamped];
}
export function clampThinkingBudgetToAnswerRoom(budget: number, ceiling: number): number {
	return Math.min(budget, Math.max(0, ceiling - MIN_ANSWER_TOKENS));
}
export function adjustMaxTokensForThinking(
	baseMaxTokens: number | undefined,
	modelMaxTokens: number,
	level: ThinkingLevel,
	customBudgets?: ThinkingBudgets,
): { maxTokens: number; thinkingBudget: number } {
	const budget = thinkingBudgetForLevel(level, customBudgets);
	const maxTokens = baseMaxTokens === undefined ? modelMaxTokens : Math.min(baseMaxTokens + budget, modelMaxTokens);
	return {
		maxTokens,
		thinkingBudget: maxTokens <= budget ? clampThinkingBudgetToAnswerRoom(budget, maxTokens) : budget,
	};
}
