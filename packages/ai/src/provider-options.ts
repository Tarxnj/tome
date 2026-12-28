import type {
	Api,
	CacheRetention,
	ClassifierApi,
	ClassifierModel,
	ImageApi,
	ImageModel,
	Model,
	SamplingParams,
	ThinkingLevel,
} from "./model-types.ts";
import type { ClientIdentity } from "./utils/client-identity.ts";
import type { TelemetrySpan } from "@tome/telemetry";
import type {
	AnthropicOptions,
	AzureOpenAIResponsesOptions,
	BedrockOptions,
	GoogleOptions,
	GoogleInteractionsOptions,
	GoogleVertexOptions,
	MistralOptions,
	OpenAICodexResponsesOptions,
	OpenAICompletionsOptions,
	OpenAIResponsesOptions,
	TomeMessagesOptions,
} from "./api/shared/options.ts";
import type {
	DeferredHandle,
	ImagesContext,
	AssistantImages,
	ClassifierContext,
	ClassifierResult,
	TranscriptContext,
} from "./message-types.ts";
import type { AssistantMessageEventStream } from "./utils/event-stream.ts";
export type { AssistantMessageEventStream } from "./utils/event-stream.ts";

export type ToolChoice = "auto" | "none";
export interface ThinkingBudgets {
	minimal?: number;
	low?: number;
	medium?: number;
	high?: number;
}
export type Transport = "sse" | "websocket" | "websocket-cached" | "auto";
export type ProviderEnv = Record<string, string>;
export type ProviderHeaders = Record<string, string | null>;
export type FetchFunction = typeof globalThis.fetch;
export interface ProviderResponse {
	status: number;
	headers: Record<string, string>;
}
export interface ProviderRequestOptions<TModel = Model<Api>> {
	identity?: ClientIdentity;
	signal?: AbortSignal;
	telemetry?: TelemetrySpan;
	apiKey?: string;
	fetch?: FetchFunction;
	env?: ProviderEnv;
	onPayload?: (payload: unknown, model: TModel) => unknown | undefined | Promise<unknown | undefined>;
	/** Called for each received response, including failed retry attempts. Header availability depends on the transport. */
	onResponse?: (response: ProviderResponse, model: TModel) => void | Promise<void>;
	headers?: ProviderHeaders;
	timeoutMs?: number;
	maxRetries?: number;
	/** Maximum accepted server retry delay in milliseconds. Finite and nonnegative; 0 disables the cap. */
	maxRetryDelayMs?: number;
}
export interface StreamOptions extends ProviderRequestOptions<Model<Api>> {
	onProviderStreamEvent?: (data: unknown, model: Model<Api>) => void | Promise<void>;
	temperature?: number;
	samplingParams?: SamplingParams;
	maxTokens?: number;
	transport?: Transport;
	cacheRetention?: CacheRetention;
	sessionId?: string;
	disableContinuation?: boolean;
	websocketConnectTimeoutMs?: number;
	metadata?: Record<string, unknown>;
}
export type ProviderStreamOptions = StreamOptions & Record<string, unknown>;
export interface DeferredFetchOptions extends ProviderRequestOptions<Model<Api>> {
	wait?: number;
}
export type DeferredCancelOptions = ProviderRequestOptions<Model<Api>>;
export interface ApiOptionsMap {
	"anthropic-messages": AnthropicOptions;
	"openai-completions": OpenAICompletionsOptions;
	"openai-responses": OpenAIResponsesOptions;
	"openai-codex-responses": OpenAICodexResponsesOptions;
	"azure-openai-responses": AzureOpenAIResponsesOptions;
	"google-generative-ai": GoogleOptions;
	"google-interactions": GoogleInteractionsOptions;
	"google-vertex": GoogleVertexOptions;
	"mistral-conversations": MistralOptions;
	"bedrock-converse-stream": BedrockOptions;
	"tome-messages": TomeMessagesOptions;
}
export type ApiStreamOptions<A extends Api> = A extends keyof ApiOptionsMap ? ApiOptionsMap[A] : ProviderStreamOptions;
export interface ProviderStreams {
	stream(model: Model<Api>, context: TranscriptContext, options?: StreamOptions): AssistantMessageEventStream;
	streamSimple(
		model: Model<Api>,
		context: TranscriptContext,
		options?: SimpleStreamOptions,
	): AssistantMessageEventStream;
	fetchDeferred?(
		model: Model<Api>,
		handle: DeferredHandle,
		options?: DeferredFetchOptions,
	): AssistantMessageEventStream;
	cancelDeferred?(model: Model<Api>, handle: DeferredHandle, options?: DeferredCancelOptions): Promise<void>;
}
export interface ProviderImages {
	generateImages(
		model: ImageModel<ImageApi>,
		context: ImagesContext,
		options?: ImagesOptions,
	): Promise<AssistantImages>;
}
export interface ProviderClassifier {
	classify(
		model: ClassifierModel<ClassifierApi>,
		context: ClassifierContext,
		options?: ClassifierOptions,
	): Promise<ClassifierResult>;
}
export interface ClassifierOptions extends ProviderRequestOptions<ClassifierModel<ClassifierApi>> {
	temperature?: number;
	sessionId?: string;
}
export interface ImagesOptions extends ProviderRequestOptions<ImageModel<ImageApi>> {
	aspectRatio?: string;
	size?: string;
	sessionId?: string;
	metadata?: Record<string, unknown>;
}
export type ProviderImagesOptions = ImagesOptions & Record<string, unknown>;
export interface SimpleStreamOptions extends StreamOptions {
	toolChoice?: ToolChoice;
	reasoning?: ThinkingLevel;
	deferred?: boolean | { window?: "15m" | "1h" | "24h" };
	thinkingBudgets?: ThinkingBudgets;
}
export type StreamFunction<A extends Api = Api, O extends StreamOptions = StreamOptions> = (
	model: Model<A>,
	context: TranscriptContext,
	options?: O,
) => AssistantMessageEventStream;
export type ImagesFunction<O extends ImagesOptions = ImagesOptions> = (
	model: ImageModel<ImageApi>,
	context: ImagesContext,
	options?: O,
) => Promise<AssistantImages>;
export type ClassifierFunction<O extends ClassifierOptions = ClassifierOptions> = (
	model: ClassifierModel<ClassifierApi>,
	context: ClassifierContext,
	options?: O,
) => Promise<ClassifierResult>;
