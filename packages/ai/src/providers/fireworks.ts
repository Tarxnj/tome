import { anthropicMessagesApi } from "../api/anthropic/messages.lazy.ts";
import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { envApiKeyAuth } from "../auth/methods.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import { FIREWORKS_MODELS } from "./fireworks.models.ts";
export function fireworksProvider(): Provider<"anthropic-messages" | "openai-completions"> {
	return createProvider({
		id: "fireworks",
		name: "Fireworks",
		baseUrl: "https://api.fireworks.ai/inference",
		models: Object.values(FIREWORKS_MODELS),
		api: { "anthropic-messages": anthropicMessagesApi(), "openai-completions": openAICompletionsApi() },
		auth: { apiKey: envApiKeyAuth("Fireworks API key", ["FIREWORKS_API_KEY"]) },
	});
}
