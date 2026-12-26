import type { ImagesFunction } from "../../types.ts";
import { formatThrownValue } from "../../utils/diagnostics.ts";
import { registerImagesApiProvider } from "../../images-api-registry.ts";

function lazyImages(load: () => Promise<{ generateImages: ImagesFunction }>): ImagesFunction {
	let pending: ReturnType<typeof load> | undefined;
	return async (model, context, options) => {
		try {
			pending ??= load().catch((error) => {
				pending = undefined;
				throw error;
			});
			const adapter = await pending;
			return await adapter.generateImages(model, context, options);
		} catch (error) {
			return {
				api: model.api,
				provider: model.provider,
				model: model.id,
				output: [],
				stopReason: "error",
				errorMessage: formatThrownValue(error),
				timestamp: Date.now(),
			};
		}
	};
}

export const generateChatImagesOpenRouter = lazyImages(() => import("../../api/openrouter/chat-images.ts"));
export const generateImagesOpenRouter = lazyImages(() => import("../../api/openrouter/images.ts"));

export function registerBuiltInImagesApiProviders(): void {
	registerImagesApiProvider({ api: "openrouter-chat-images", generateImages: generateChatImagesOpenRouter });
	registerImagesApiProvider({ api: "openrouter-images", generateImages: generateImagesOpenRouter });
}
registerBuiltInImagesApiProviders();
