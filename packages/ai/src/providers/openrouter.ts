import { readResponseText, waitForHeaders } from "../internal/stream-cleanup.ts";
import { cancelStream } from "../utils/abort.ts";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { anthropicMessagesApi } from "../api/anthropic/messages.lazy.ts";
import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { openrouterImagesApi } from "../api/openrouter/images.lazy.ts";
import { openrouterChatImagesApi } from "../api/openrouter/chat-images.lazy.ts";
import { typesafeSystemOneApi } from "../api/typesafe/system-one.lazy.ts";
import { envApiKeyAuth, lazyOAuth } from "../auth/methods.ts";
import { loadOpenRouterOAuth } from "../auth/oauth/flow-loaders.ts";
import { createProvider, type Provider, type RefreshModelsContext } from "../model-registry.ts";
import type { AnyModel } from "../types.ts";
import { isModelType } from "../utils/model-operations.ts";
import { OPENROUTER_CLASSIFIER_MODELS, OPENROUTER_IMAGE_MODELS, OPENROUTER_MODELS } from "./openrouter.models.ts";
import { openRouterCost, type OpenRouterPricing } from "./openrouter-catalog.ts";

const baseUrl = "https://openrouter.ai/api/v1";
const catalogResponse = Type.Object({ data: Type.Array(Type.Unknown()) });
const catalogRow = Type.Object({
	id: Type.String(),
	context_length: Type.Optional(Type.Unknown()),
	top_provider: Type.Optional(Type.Unknown()),
	pricing: Type.Optional(Type.Unknown()),
});
const limits = Type.Object({
	context_length: Type.Optional(Type.Unknown()),
	max_completion_tokens: Type.Optional(Type.Unknown()),
});
const priceFields = {
	prompt: Type.Optional(Type.String()),
	completion: Type.Optional(Type.String()),
	input_cache_write: Type.Optional(Type.String()),
	input_cache_read: Type.Optional(Type.String()),
};
const priceSchema = Type.Object({ ...priceFields, overrides: Type.Optional(Type.Unknown()) });
const tierSchema = Type.Object({
	...priceFields,
	min_prompt_tokens: Type.Number(),
	utc_start: Type.Optional(Type.Number()),
	utc_end: Type.Optional(Type.Number()),
	utc_days: Type.Optional(Type.Array(Type.String())),
});

function readPricing(value: unknown): OpenRouterPricing | undefined {
	if (!Value.Check(priceSchema, value)) return;
	const { overrides, ...base } = value;
	if (!Array.isArray(overrides)) return base;
	return { ...base, overrides: overrides.filter((row) => Value.Check(tierSchema, row)) };
}

function tokenLimit(value: unknown) {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export async function personalizeOpenRouterCatalog(
	catalog: readonly AnyModel[],
	context: Pick<RefreshModelsContext, "signal" | "allowNetwork"> & Partial<RefreshModelsContext>,
): Promise<readonly AnyModel[]> {
	context.signal.throwIfAborted();
	if (!context.allowNetwork) return catalog;
	const { credential } = context;
	const key = credential?.type === "oauth" ? credential.access : credential?.key;
	if (!key) return catalog;
	const signal = AbortSignal.any([context.signal, AbortSignal.timeout(15000)]);
	const pending = fetch(`${(context.baseUrl ?? baseUrl).replace(/\/+$/, "")}/models/user`, {
		headers: { accept: "application/json", authorization: `Bearer ${key}` },
		redirect: "error",
		signal,
	});
	const response = await waitForHeaders(pending, signal);
	if (signal.aborted) {
		cancelStream(response.body);
		signal.throwIfAborted();
	}
	if ([401, 403, 404].includes(response.status)) {
		cancelStream(response.body);
		return catalog;
	}
	if (!response.ok) {
		cancelStream(response.body);
		throw new Error(`OpenRouter model list request failed: ${response.status}`);
	}
	const body: unknown = JSON.parse(await readResponseText(response, signal));
	signal.throwIfAborted();
	if (!Value.Check(catalogResponse, body)) throw new Error("Invalid OpenRouter model list response");
	const allowed = new Map<string, Static<typeof catalogRow>>();
	for (const row of body.data) {
		if (Value.Check(catalogRow, row)) allowed.set(row.id, row);
	}
	const personalized: AnyModel[] = [];
	for (const model of catalog) {
		if (!isModelType(model, "chat")) {
			personalized.push(model);
			continue;
		}
		const row = allowed.get(model.id);
		if (!row) continue;
		const provider = Value.Check(limits, row.top_provider) ? row.top_provider : undefined;
		const pricing = readPricing(row.pricing);
		personalized.push({
			...model,
			contextWindow: tokenLimit(provider?.context_length) ?? tokenLimit(row.context_length) ?? model.contextWindow,
			maxTokens: tokenLimit(provider?.max_completion_tokens) ?? model.maxTokens,
			cost: pricing ? openRouterCost(pricing) : model.cost,
		});
	}
	return personalized;
}
export function openrouterProvider(): Provider<"anthropic-messages" | "openai-completions"> {
	return createProvider<"anthropic-messages" | "openai-completions">({
		id: "openrouter",
		recommendedModel: "anthropic/claude-sonnet-4.5",
		name: "OpenRouter",
		baseUrl,
		models: [
			...Object.values(OPENROUTER_MODELS),
			...Object.values(OPENROUTER_IMAGE_MODELS),
			...Object.values(OPENROUTER_CLASSIFIER_MODELS),
		],
		auth: {
			apiKey: envApiKeyAuth("OpenRouter API key", ["OPENROUTER_API_KEY"]),
			oauth: lazyOAuth({
				name: "OpenRouter OAuth",
				loginLabel: "Sign in with OpenRouter",
				load: loadOpenRouterOAuth,
			}),
		},
		api: { "anthropic-messages": anthropicMessagesApi(), "openai-completions": openAICompletionsApi() },
		images: { "openrouter-images": openrouterImagesApi(), "openrouter-chat-images": openrouterChatImagesApi() },
		classifiers: { "typesafe-system-one": typesafeSystemOneApi() },
	});
}
