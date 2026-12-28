import { assertRequestObject } from "../internal/request-payload.ts";
import { resolveAzureBaseUrl, resolveDeploymentName } from "../api/azure/config.ts";
import { azureOpenAIResponsesApi } from "../api/azure/responses.lazy.ts";
import { lazyStream } from "../api/shared/lazy.ts";
import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { envApiKeyAuth } from "../auth/methods.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import type { Api, Model, ProviderStreams, StreamOptions } from "../types.ts";
import { AZURE_MODELS } from "./azure.models.ts";

function deployment<O extends StreamOptions>(model: Model<Api>, options: O | undefined) {
	const name = resolveDeploymentName(model, options);
	if (name === model.id) return options;
	return {
		...options,
		onPayload: async (payload: unknown, original: Model<Api>) => {
			assertRequestObject(payload);
			const body = { ...payload, model: name };
			const replacement = await options?.onPayload?.(body, original);
			return replacement === undefined ? body : replacement;
		},
	};
}
function azureCompletions(): ProviderStreams {
	const api = openAICompletionsApi();
	// Resolve configuration inside the lazy stream so setup errors become stream results.
	return {
		stream: (model, context, options) =>
			lazyStream(model, async () =>
				api.stream({ ...model, baseUrl: resolveAzureBaseUrl(model, options) }, context, deployment(model, options)),
			),
		streamSimple: (model, context, options) =>
			lazyStream(model, async () =>
				api.streamSimple(
					{ ...model, baseUrl: resolveAzureBaseUrl(model, options) },
					context,
					deployment(model, options),
				),
			),
	};
}
export function azureProvider(): Provider<"azure-openai-responses" | "openai-completions"> {
	return createProvider({
		id: "azure",
		name: "Azure",
		models: Object.values(AZURE_MODELS),
		auth: { apiKey: envApiKeyAuth("Azure OpenAI API key", ["AZURE_OPENAI_API_KEY"]) },
		api: { "azure-openai-responses": azureOpenAIResponsesApi(), "openai-completions": azureCompletions() },
	});
}
