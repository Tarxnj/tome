import {
	getSupportedThinkingLevels,
	type AnyModel,
	type ModelCost,
	type ModelCostRates,
	type Provider,
} from "@tome/ai";
import { isDeepStrictEqual } from "node:util";
import { ModelPromptCacheSchema } from "@tome/ai/providers/model-schema";
import { Check } from "typebox/value";
import { isPluginName } from "@tome/kit/plugins";
import type { ProviderCatalogEntry } from "@tome/shared";
import type { AgentExtension } from "../../../src/extensions/agent-extension.js";

// Custom endpoint IDs cannot contain dots. A plugin owns only its own namespace.
export const isPluginProvider = (id: string) => id.startsWith("plugin.");

function rates({ input, output, cacheRead, cacheWrite }: ModelCostRates) {
	if (![input, output, cacheRead, cacheWrite].every((rate) => Number.isFinite(rate) && rate >= 0))
		throw new Error("Invalid model prices.");
	return { input, output, cacheRead, cacheWrite };
}

function pricing(cost: ModelCost) {
	if (
		!cost ||
		(cost.imageOutput !== undefined && (!Number.isFinite(cost.imageOutput) || cost.imageOutput < 0)) ||
		(cost.tiers !== undefined && !Array.isArray(cost.tiers))
	)
		throw new Error("Invalid model prices.");
	const tiers = cost.tiers?.map((tier) => {
		if (!Number.isSafeInteger(tier?.inputTokensAbove) || tier.inputTokensAbove < 0)
			throw new Error("Invalid model price threshold.");
		return { ...rates(tier), inputTokensAbove: tier.inputTokensAbove };
	});
	return { ...rates(cost), imageOutput: cost.imageOutput, tiers };
}

function modalities(value: readonly string[]) {
	return Array.isArray(value) && value.length > 0 && value.every((item) => item === "text" || item === "image");
}
function validWindow(tokens: number) {
	return Number.isSafeInteger(tokens) && tokens > 0;
}

function describeModel(provider: Provider, model: AnyModel) {
	const { id, name, api, input, type = "chat", rank, label } = model;
	const valid = (text: string) => typeof text === "string" && !!text.trim();
	if (
		model.provider !== provider.id ||
		!valid(id) ||
		!valid(api) ||
		!valid(name) ||
		(rank !== undefined && !Number.isFinite(rank)) ||
		(label !== undefined && typeof label !== "string") ||
		!modalities(input)
	)
		throw new Error(`Invalid model for ${provider.id}.`);
	const summary = { id, name, api, type, input, rank, label, cost: pricing(model.cost) };
	if (
		model.type === "image" &&
		typeof provider.generateImages === "function" &&
		modalities(model.output) &&
		model.output.includes("image")
	)
		return { ...summary, output: model.output };
	if (model.type === "classifier" && typeof provider.classify === "function" && validWindow(model.contextWindow))
		return { ...summary, contextWindow: model.contextWindow };
	if (
		(model.type === "chat" || model.type === undefined) &&
		typeof model.reasoning === "boolean" &&
		validWindow(model.contextWindow) &&
		validWindow(model.maxTokens)
	) {
		if (model.promptCache !== undefined && !Check(ModelPromptCacheSchema, model.promptCache))
			throw new Error(`Invalid prompt cache lifetime for ${provider.id}.`);
		return {
			...summary,
			contextWindow: model.contextWindow,
			maxTokens: model.maxTokens,
			reasoning: model.reasoning,
			efforts: getSupportedThinkingLevels(model),
			promptCache: model.promptCache && { short: model.promptCache.short, long: model.promptCache.long },
		};
	}
	throw new Error(`Invalid model capabilities for ${provider.id}.`);
}

export function providerContract({ name, providers }: AgentExtension) {
	if (providers === undefined) return;
	if (!Array.isArray(providers) || !isPluginName(name))
		throw new Error("Expected a plugin name and a list of providers.");
	const root = `plugin.${name}`;
	const seen = new Set<string>();
	return providers.map((provider: Provider) => {
		const id = provider?.id;
		if (
			typeof id !== "string" ||
			(id !== root && !(id.startsWith(`${root}.`) && isPluginName(id.slice(root.length + 1))))
		)
			throw new Error(`Provider ID must be ${root} or ${root}.<name>.`);
		if (seen.has(id)) throw new Error(`Duplicate provider: ${id}`);
		seen.add(id);
		const { apiKey, oauth } = provider.auth ?? {};
		if (
			typeof provider.name !== "string" ||
			!provider.name.trim() ||
			(!apiKey && !oauth) ||
			(apiKey && typeof apiKey.resolve !== "function") ||
			(apiKey?.login !== undefined && typeof apiKey.login !== "function") ||
			(oauth && [oauth.login, oauth.refresh, oauth.toAuth].some((fn) => typeof fn !== "function")) ||
			[provider.stream, provider.streamSimple, provider.getModels].some((fn) => typeof fn !== "function")
		)
			throw new Error(`Invalid provider: ${id}`);
		const chat = provider.getModels();
		const models = provider.getAllModels?.() ?? chat;
		const declared = models.map((model) => describeModel(provider, model));
		const metadata = provider.getMetadata?.();
		const keys = new Map(declared.map((item) => [`${item.type}\0${item.id}`, item]));
		if (keys.size !== models.length) throw new Error(`Duplicate model for ${id}.`);
		for (const item of chat) {
			const key = `chat\0${item.id}`;
			if (!isDeepStrictEqual(keys.get(key), describeModel(provider, item)))
				throw new Error(`Inconsistent chat models for ${id}.`);
			keys.delete(key);
		}
		if ([...keys.values()].some((item) => item.type === "chat")) throw new Error(`Incomplete chat models for ${id}.`);
		// Compare public capabilities across workers. Credentials and headers never belong in this record.
		return {
			id,
			name: provider.name,
			recommendedModel: metadata?.recommendedModel,
			chatApis: metadata?.apis.chat,
			imageApis: metadata?.apis.image,
			classifierApis: metadata?.apis.classifier,
			apiKey: !!apiKey,
			login: !!apiKey?.login,
			oauth: !!oauth,
			models: declared,
		};
	});
}

export function providerRecommendation(provider: Provider | undefined) {
	try {
		return provider?.getMetadata?.().recommendedModel ?? undefined;
	} catch {
		return undefined;
	}
}

export function providerEntry(provider: Provider): ProviderCatalogEntry {
	const { id, name, auth } = provider;
	const description = `Provided by the ${id.split(".")[1]} plugin`;
	return {
		id,
		name,
		mark: null,
		summary: description,
		keySummary: description,
		supportsApiKey: !!auth.apiKey?.login,
		interactiveKey: !!auth.apiKey?.login,
		supportsOAuth: !!auth.oauth,
		envVars: [],
		defaultModel: providerRecommendation(provider) ?? "",
	};
}
