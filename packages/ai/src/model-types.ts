import type {
	AnthropicMessagesCompat,
	BedrockCompat,
	GoogleCompat,
	MistralConversationsCompat,
	OpenAICompletionsCompat,
	OpenAIResponsesCompat,
	SystemOneCompat,
} from "./providers/compat-schema.ts";
import type {
	ModelCost,
	ModelInputLimits,
	ModelInputModality,
	ModelPromptCache,
	ModelThinkingLevel,
	ThinkingLevelMap,
} from "./providers/model-schema.ts";

export type {
	AnthropicAllowedFallbackModel,
	AnthropicMessagesCompat,
	BedrockCompat,
	ChatTemplateKwargValue,
	GoogleCompat,
	MistralConversationsCompat,
	OpenAICompletionsCompat,
	OpenAIResponsesCompat,
	OpenRouterRouting,
	SessionAffinityFormat,
	ThinkingTokenBudgetField,
	SystemOneCompat,
	VercelGatewayRouting,
} from "./providers/compat-schema.ts";
export type {
	CacheRetention,
	ModelCost,
	ModelCostRates,
	ModelCostTier,
	ModelImageInputLimits,
	ModelImageResizeOptions,
	ModelInputLimits,
	ModelInputModality,
	ModelPromptCache,
	ModelThinkingLevel,
	ThinkingLevel,
	ThinkingLevelMap,
} from "./providers/model-schema.ts";

export type KnownApi =
	| "openai-completions"
	| "mistral-conversations"
	| "openai-responses"
	| "azure-openai-responses"
	| "openai-codex-responses"
	| "anthropic-messages"
	| "bedrock-converse-stream"
	| "google-generative-ai"
	| "google-interactions"
	| "google-vertex"
	| "tome-messages";
export type Api = KnownApi | (string & {});
export type KnownImageApi = "openrouter-chat-images" | "openrouter-images" | "tome-image";
export type ImageApi = KnownImageApi | (string & {});
export type KnownClassifierApi =
	| "tome-decision"
	| "typesafe-system-one"
	| "cloudflare-workers-ai-system-one"
	| "llama-cpp-classify"
	| "openai-decisions";
export type ClassifierApi = KnownClassifierApi | (string & {});
export type KnownProvider =
	| "amazon-bedrock"
	| "ant-ling"
	| "anthropic"
	| "google"
	| "google-ai-ultra"
	| "google-vertex"
	| "openai"
	| "azure"
	| "openai-codex"
	| "typesafe"
	| "nvidia"
	| "deepseek"
	| "github-copilot"
	| "xai"
	| "groq"
	| "cerebras"
	| "openrouter"
	| "vercel-ai-gateway"
	| "zai"
	| "zai-coding-cn"
	| "mistral"
	| "minimax"
	| "minimax-cn"
	| "moonshotai"
	| "moonshotai-cn"
	| "huggingface"
	| "fireworks"
	| "together"
	| "baseten"
	| "opencode"
	| "opencode-go"
	| "kimi-coding"
	| "meta"
	| "cloudflare-workers-ai"
	| "cloudflare-ai-gateway"
	| "qwen-token-plan"
	| "qwen-token-plan-cn"
	| "qwen-token-plan-individual"
	| "qwen-token-plan-individual-cn"
	| "xiaomi"
	| "xiaomi-token-plan-cn"
	| "xiaomi-token-plan-ams"
	| "xiaomi-token-plan-sgp";
export type ProviderId = KnownProvider | string;
export type SamplingParams = Record<string, unknown>;
export type SamplingParamsByThinkingLevel = Partial<Record<ModelThinkingLevel, SamplingParams>>;

export interface TextSignatureV1 {
	v: 1;
	id: string;
	phase?: "commentary" | "final_answer";
}
export interface TextContent {
	type: "text";
	text: string;
	textSignature?: string;
}
export interface ThinkingContent {
	type: "thinking";
	thinking: string;
	thinkingSignature?: string;
	redacted?: boolean;
}
export interface ImageContent {
	type: "image";
	data: string;
	mimeType: string;
}

export interface BaseModel<A extends string> {
	/** Optional provider ordering. Lower ranks appear first. */
	rank?: number;
	/** Optional short description shown with the model name. */
	label?: string;
	id: string;
	name: string;
	api: A;
	provider: ProviderId;
	baseUrl: string;
	input: ModelInputModality[];
	inputLimits?: ModelInputLimits;
	cost: ModelCost;
	headers?: Record<string, string>;
}
interface ChatCompatibility {
	"openai-completions": OpenAICompletionsCompat;
	"openai-responses": OpenAIResponsesCompat;
	"azure-openai-responses": OpenAIResponsesCompat;
	"openai-codex-responses": OpenAIResponsesCompat;
	"anthropic-messages": AnthropicMessagesCompat;
	"bedrock-converse-stream": BedrockCompat;
	"mistral-conversations": MistralConversationsCompat;
	"google-generative-ai": GoogleCompat;
	"google-vertex": GoogleCompat;
}

export interface Model<A extends Api> extends BaseModel<A> {
	type?: "chat";
	reasoning: boolean;
	thinkingLevelMap?: ThinkingLevelMap;
	promptCache?: ModelPromptCache;
	contextWindow: number;
	maxTokens: number;
	samplingParams?: SamplingParams;
	samplingParamsByThinkingLevel?: SamplingParamsByThinkingLevel;
	compat?: A extends keyof ChatCompatibility ? ChatCompatibility[A] : never;
}
export interface ImageModel<A extends ImageApi> extends BaseModel<A> {
	type: "image";
	output: ("text" | "image")[];
}
export interface ClassifierModel<A extends ClassifierApi> extends BaseModel<A> {
	type: "classifier";
	contextWindow: number;
	compat?: A extends "typesafe-system-one" | "cloudflare-workers-ai-system-one" ? SystemOneCompat : never;
}
export interface ModelTypeMap {
	chat: Model<Api>;
	image: ImageModel<ImageApi>;
	classifier: ClassifierModel<ClassifierApi>;
}
export type ModelType = keyof ModelTypeMap;
export type AnyModel = ModelTypeMap[ModelType];
