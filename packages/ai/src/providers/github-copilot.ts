import { anthropicMessagesApi } from "../api/anthropic/messages.lazy.ts";
import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { openAIResponsesApi } from "../api/openai/responses.lazy.ts";
import { openAIDecisionsApi } from "../api/openai/decisions.lazy.ts";
import { typesafeSystemOneApi } from "../api/typesafe/system-one.lazy.ts";
import { envApiKeyAuth, lazyOAuth } from "../auth/methods.ts";
import { loadGitHubCopilotOAuth } from "../auth/oauth/flow-loaders.ts";
import { createProvider, isModelType, type Provider } from "../model-registry.ts";
import type { Credential } from "../auth/auth-provider.ts";
import type { ProviderClassifier } from "../types.ts";
import { GITHUB_COPILOT_CLASSIFIER_MODELS, GITHUB_COPILOT_MODELS } from "./github-copilot.models.ts";

function accountModels(
	credential: Credential | undefined,
	key: "availableModelIds" | "availableClassifierModelIds",
): Set<string> | undefined {
	const ids = credential?.type === "oauth" ? credential[key] : undefined;
	return Array.isArray(ids) && ids.every((id) => typeof id === "string") ? new Set(ids) : undefined;
}
function versioned(classifier: ProviderClassifier): ProviderClassifier {
	return {
		classify: (model, context, options) => {
			const trimmed = model.baseUrl.replace(/\/+$/, "");
			const baseUrl = trimmed.endsWith("/v1") ? trimmed : `${trimmed}/v1`;
			return classifier.classify({ ...model, baseUrl }, context, options);
		},
	};
}

export function githubCopilotProvider(): Provider<"anthropic-messages" | "openai-completions" | "openai-responses"> {
	return createProvider<"anthropic-messages" | "openai-completions" | "openai-responses">({
		id: "github-copilot",
		name: "GitHub Copilot",
		baseUrl: "https://api.individual.githubcopilot.com",
		auth: {
			apiKey: envApiKeyAuth("GitHub Copilot token", ["COPILOT_GITHUB_TOKEN"]),
			oauth: lazyOAuth({
				name: "GitHub Copilot",
				isSubscription: true,
				load: loadGitHubCopilotOAuth,
			}),
		},
		models: [...Object.values(GITHUB_COPILOT_MODELS), ...Object.values(GITHUB_COPILOT_CLASSIFIER_MODELS)],
		filterModels(models, credential) {
			const available = accountModels(credential, "availableModelIds");
			return available ? models.filter((model) => available.has(model.id)) : models;
		},
		filterAllModels(models, credential) {
			const chat = accountModels(credential, "availableModelIds"),
				classifiers = accountModels(credential, "availableClassifierModelIds");
			return models.filter((model) => {
				const available = isModelType(model, "classifier")
					? classifiers
					: isModelType(model, "chat")
						? chat
						: undefined;
				return !available || available.has(model.id);
			});
		},
		api: {
			"anthropic-messages": anthropicMessagesApi(),
			"openai-completions": openAICompletionsApi(),
			"openai-responses": openAIResponsesApi(),
		},
		classifiers: {
			"typesafe-system-one": versioned(typesafeSystemOneApi()),
			"openai-decisions": versioned(openAIDecisionsApi()),
		},
	});
}
