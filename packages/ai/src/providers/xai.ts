import { openAIResponsesApi } from "../api/openai/responses.lazy.ts";
import { envApiKeyAuth, lazyOAuth } from "../auth/methods.ts";
import { loadXaiOAuth } from "../auth/oauth/flow-loaders.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import { XAI_MODELS } from "./xai.models.ts";
export function xaiProvider(): Provider<"openai-responses"> {
	return createProvider({
		id: "xai",
		name: "xAI",
		recommendedModel: XAI_MODELS["grok-4.7"].id,
		baseUrl: "https://api.x.ai/v1",
		models: Object.values(XAI_MODELS),
		api: openAIResponsesApi(),
		auth: {
			apiKey: envApiKeyAuth("xAI API key", ["XAI_API_KEY"]),
			oauth: lazyOAuth({
				name: "xAI (Grok/X subscription)",
				isSubscription: true,
				loginLabel: "Sign in with SuperGrok or X Premium",
				load: loadXaiOAuth,
			}),
		},
	});
}
