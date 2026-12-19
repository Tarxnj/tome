import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { envApiKeyAuth } from "../auth/methods.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import { DEEPSEEK_MODELS } from "./deepseek.models.ts";

export function deepseekProvider(): Provider<"openai-completions"> {
	const auth = envApiKeyAuth("DeepSeek API key", ["DEEPSEEK_API_KEY"]);
	return createProvider({
		id: "deepseek",
		name: "DeepSeek",
		baseUrl: "https://api.deepseek.com",
		models: Object.values(DEEPSEEK_MODELS),
		api: openAICompletionsApi(),
		auth: { apiKey: auth },
	});
}
