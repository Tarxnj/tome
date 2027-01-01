import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { envApiKeyAuth } from "../auth/methods.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import { MOONSHOTAI_MODELS } from "./moonshotai.models.ts";

export function moonshotaiProvider(): Provider<"openai-completions"> {
	const auth = envApiKeyAuth("Moonshot AI API key", ["MOONSHOT_API_KEY"]);
	return createProvider({
		id: "moonshotai",
		name: "Moonshot AI",
		recommendedModel: MOONSHOTAI_MODELS["kimi-k3.1-pro"].id,
		baseUrl: "https://api.moonshot.ai/v1",
		models: Object.values(MOONSHOTAI_MODELS),
		api: openAICompletionsApi(),
		auth: { apiKey: auth },
	});
}
