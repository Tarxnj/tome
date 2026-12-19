import { openAICompletionsApi } from "../api/openai/chat-completions.lazy.ts";
import { typesafeSystemOneApi } from "../api/typesafe/system-one.lazy.ts";
import { envApiKeyAuth } from "../auth/methods.ts";
import { createProvider, type Provider } from "../model-registry.ts";
import type { ClassifierModel } from "../types.ts";
import { BASETEN_CLASSIFIER_MODELS, BASETEN_MODELS } from "./baseten.models.ts";

export function basetenProvider(): Provider<"openai-completions"> {
	const auth = envApiKeyAuth("Baseten API key", ["BASETEN_API_KEY"]);
	return createProvider<"openai-completions">({
		id: "baseten",
		name: "Baseten",
		baseUrl: "https://inference.baseten.co/v1",
		models: [
			...Object.values(BASETEN_MODELS),
			...Object.values<ClassifierModel<"typesafe-system-one">>(BASETEN_CLASSIFIER_MODELS),
		],
		api: openAICompletionsApi(),
		classifiers: { "typesafe-system-one": typesafeSystemOneApi() },
		auth: { apiKey: auth },
	});
}
