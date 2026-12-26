import { lazyApi } from "../shared/lazy.ts";
import type { AnthropicMessagesSettings } from "../shared/options.ts";

export function anthropicMessagesApi(settings?: AnthropicMessagesSettings) {
	const api = lazyApi(() => import("./messages.ts"));
	if (!settings) return api;
	return {
		...api,
		stream: (model, context, options) => api.stream(model, context, { ...settings, ...options }),
		streamSimple: (model, context, options) => api.streamSimple(model, context, { ...settings, ...options }),
	} satisfies typeof api;
}
