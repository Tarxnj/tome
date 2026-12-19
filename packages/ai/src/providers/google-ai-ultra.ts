import { loadGooglePlanOAuth } from "../auth/oauth/flow-loaders.ts";
import { googleInteractionsApi } from "../api/google/interactions.lazy.ts";
import { lazyOAuth } from "../auth/methods.ts";
import type { GoogleAiUltraClient } from "../auth/oauth/google-ai-ultra.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import { GOOGLE_AI_ULTRA_MODELS } from "./google-ai-ultra.models.ts";

export type { GoogleAiUltraClient };

export function googleAiUltraProvider(client: GoogleAiUltraClient): Provider<"google-interactions"> {
	return createProvider({
		id: "google-ai-ultra",
		name: "Google AI Ultra",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		models: Object.values(GOOGLE_AI_ULTRA_MODELS),
		api: googleInteractionsApi(),
		auth: {
			oauth: lazyOAuth({
				name: "Google AI Ultra",
				loginLabel: "Sign in with Google",
				signedInLabel: "Google AI Ultra connected",
				isSubscription: true,
				load: () => loadGooglePlanOAuth(client),
			}),
		},
	});
}
