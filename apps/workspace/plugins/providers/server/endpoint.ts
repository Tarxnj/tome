import { createProvider, type Model, type Provider } from "@tome/ai";
import { anthropicMessagesApi } from "@tome/ai/api/anthropic/messages.lazy";
import { googleGenerativeAIApi } from "@tome/ai/api/google/generative-ai.lazy";
import { mistralConversationsApi } from "@tome/ai/api/mistral/conversations.lazy";
import { openAICompletionsApi } from "@tome/ai/api/openai/chat-completions.lazy";
import { openAIResponsesApi } from "@tome/ai/api/openai/responses.lazy";
import { cancelStream } from "@tome/ai/utils/abort";
import {
	endpointDefaults,
	parseServiceUrl,
	type EndpointApi,
	type EndpointModel,
	type EndpointModels,
} from "@tome/shared";
import { HttpError } from "@tome/spine/http";
import { isRecord } from "@tome/spine/json";
import type { SecretBox } from "../../../src/security.js";
import type { CustomProviderRecord } from "./custom-provider-store.js";

function versioned(api: EndpointApi) {
	return api === "anthropic-messages" || api === "mistral-conversations";
}

function modelBase(url: string, api: EndpointApi) {
	// These two transports already append /v1 to the supplied root.
	return versioned(api) ? url.replace(/\/v1$/, "") : url;
}

export function endpointUrl(value: string) {
	const url = value.trim().replace(/\/+$/, "");
	const parsed = parseServiceUrl(url);
	return parsed && !/[?#\r\n\t]/.test(url) ? url : undefined;
}

export function endpointModels(models: EndpointModels, fallback: string, api: EndpointApi = "openai-completions") {
	const first = models[0];
	const defaultModel = fallback.trim() || (typeof first === "string" ? first : first?.id);
	if (!defaultModel)
		throw new HttpError(400, "Specify a model ID (or make sure the endpoint lists models at /models).");
	if (/[\r\n]/.test(defaultModel)) throw new HttpError(400, "Enter one model ID on a single line.");
	const ids = new Set([defaultModel]);
	const settings = new Map<string, EndpointModel>();
	for (const entry of models) {
		if (typeof entry === "string") {
			ids.add(entry);
		} else {
			if (settings.has(entry.id)) throw new HttpError(400, "A model can have only one definition per endpoint.");
			ids.add(entry.id);
			settings.set(entry.id, entry);
		}
	}
	return {
		defaultModel,
		models: [...ids].map((id) => settings.get(id) ?? (api === "openai-completions" ? id : endpointDefaults(id, api))),
	};
}

export function buildCustomProvider(record: CustomProviderRecord, secrets: SecretBox): Provider<EndpointApi> {
	const apiKey = record.apiKeyEnc ? secrets.decrypt(record.apiKeyEnc) : undefined;
	const saved = record.models.length ? record.models : [record.defaultModel];
	const models = saved.map((item): Model<EndpointApi> => {
		const { id, name, api, contextWindow, maxTokens, cost, vision, reasoning } =
			typeof item === "string" ? endpointDefaults(item) : item;
		return {
			id,
			name: name ?? id,
			api,
			provider: record.id,
			baseUrl: modelBase(record.baseUrl, api),
			reasoning,
			input: vision ? ["text", "image"] : ["text"],
			cost,
			contextWindow,
			maxTokens,
		};
	});
	return createProvider<EndpointApi>({
		id: record.id,
		name: record.name,
		baseUrl: record.baseUrl,
		models,
		api: {
			"openai-completions": openAICompletionsApi(),
			"openai-responses": openAIResponsesApi(),
			"google-generative-ai": googleGenerativeAIApi(),
			"anthropic-messages": anthropicMessagesApi(),
			"mistral-conversations": mistralConversationsApi(),
		},
		auth: {
			apiKey: {
				name: `${record.name} key`,
				async resolve() {
					return { auth: { apiKey: apiKey || "local-no-key" }, source: "custom endpoint" };
				},
			},
		},
	});
}

export async function discoverModels(
	baseUrl: string,
	key?: string,
	api: EndpointApi = "openai-completions",
): Promise<string[]> {
	const clean = endpointUrl(baseUrl);
	if (!clean) return [];
	const google = api === "google-generative-ai";
	const apiKey = key?.trim();
	const headers: Record<string, string> = {};
	if (api === "anthropic-messages") {
		headers["anthropic-version"] = "2023-06-01";
		if (apiKey) headers["x-api-key"] = apiKey;
	} else if (apiKey) {
		if (google) headers["x-goog-api-key"] = apiKey;
		else headers.authorization = `Bearer ${apiKey}`;
	}
	const path = versioned(api) ? "/v1/models" : "/models";
	try {
		const res = await fetch(modelBase(clean, api) + path, {
			headers,
			signal: AbortSignal.timeout(4000),
			redirect: "error",
		});
		if (!res.ok) {
			cancelStream(res.body);
			return [];
		}
		const result: unknown = await res.json();
		if (!isRecord(result)) return [];
		const list = google ? result.models : result.data;
		if (!Array.isArray(list)) return [];
		const ids = new Set<string>();
		for (const entry of list) {
			if (!isRecord(entry)) continue;
			const raw = google ? entry.name : entry.id;
			if (typeof raw !== "string") continue;
			const id = google ? raw.trim().replace(/^models\//, "") : raw.trim();
			if (id && !/[\r\n]/.test(id)) ids.add(id);
			if (ids.size === 64) break;
		}
		return [...ids];
	} catch {
		// Private endpoints can serve a manually supplied model without a discovery API.
		return [];
	}
}
