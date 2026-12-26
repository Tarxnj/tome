import type { Model } from "../src/model-types.ts";

const names = {
	"gemini-4-hydrogen": "Gemini 4 Hydrogen",
	"gemini-4-neon": "Gemini 4 Neon",
	"gemini-4-carbon": "Gemini 4 Carbon",
	"gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite",
};
export const googlePlanModels: Model<"google-interactions">[] = Object.entries(names).map(([id, name]) => ({
	id,
	name,
	provider: "google-ai-ultra",
	api: "google-interactions",
	type: "chat",
	baseUrl: "https://generativelanguage.googleapis.com/v1beta",
	input: ["text", "image"],
	reasoning: true,
	contextWindow: 1048576,
	maxTokens: 65536,
	inputLimits: { maxRequestBytes: 100 * 1024 * 1024, images: { maxPerRequest: 3600 } },
	thinkingLevelMap: {
		off: null,
		minimal: id.endsWith("lite") ? "minimal" : null,
		low: "low",
		medium: "medium",
		high: "high",
		xhigh: id.endsWith("neon") || id.endsWith("hydrogen") ? "xhigh" : null,
		max: null,
	},
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
}));
