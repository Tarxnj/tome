import type { Api, AssistantMessage, Model, Usage } from "../types.ts";
import { usageFromTokens } from "./usage.ts";

export function pendingAssistantMessage(model: Pick<Model<Api>, "api" | "id" | "provider">): AssistantMessage {
	return {
		role: "assistant",
		api: model.api,
		provider: model.provider,
		model: model.id,
		content: [],
		timestamp: Date.now(),
		stopReason: "pending",
		usage: emptyUsage(),
	};
}

export function emptyUsage(): Usage {
	return usageFromTokens({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
}
