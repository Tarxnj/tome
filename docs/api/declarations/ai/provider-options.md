# packages/ai/src/provider-options.ts

[API index](../../README.md)

Source: [`packages/ai/src/provider-options.ts`](../../../../packages/ai/src/provider-options.ts).

## Symbol `ApiOptionsMap`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L86).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `"anthropic-messages"` | [Source](../../../../packages/ai/src/provider-options.ts#L87) |
| `"openai-completions"` | [Source](../../../../packages/ai/src/provider-options.ts#L88) |
| `"openai-responses"` | [Source](../../../../packages/ai/src/provider-options.ts#L89) |
| `"openai-codex-responses"` | [Source](../../../../packages/ai/src/provider-options.ts#L90) |
| `"azure-openai-responses"` | [Source](../../../../packages/ai/src/provider-options.ts#L91) |
| `"google-generative-ai"` | [Source](../../../../packages/ai/src/provider-options.ts#L92) |
| `"google-interactions"` | [Source](../../../../packages/ai/src/provider-options.ts#L93) |
| `"google-vertex"` | [Source](../../../../packages/ai/src/provider-options.ts#L94) |
| `"mistral-conversations"` | [Source](../../../../packages/ai/src/provider-options.ts#L95) |
| `"bedrock-converse-stream"` | [Source](../../../../packages/ai/src/provider-options.ts#L96) |
| `"tome-messages"` | [Source](../../../../packages/ai/src/provider-options.ts#L97) |

Referenced declarations: [`AnthropicOptions`](api/shared/options.md#symbol-anthropicoptions), [`AzureOpenAIResponsesOptions`](api/shared/options.md#symbol-azureopenairesponsesoptions), [`BedrockOptions`](api/shared/options.md#symbol-bedrockoptions), [`GoogleInteractionsOptions`](api/shared/options.md#symbol-googleinteractionsoptions), [`GoogleOptions`](api/shared/options.md#symbol-googleoptions), [`GoogleVertexOptions`](api/shared/options.md#symbol-googlevertexoptions), [`MistralOptions`](api/shared/options.md#symbol-mistraloptions), [`OpenAICodexResponsesOptions`](api/shared/options.md#symbol-openaicodexresponsesoptions), [`OpenAICompletionsOptions`](api/shared/options.md#symbol-openaicompletionsoptions), [`OpenAIResponsesOptions`](api/shared/options.md#symbol-openairesponsesoptions), [`TomeMessagesOptions`](api/shared/options.md#symbol-tomemessagesoptions).

## Symbol `ApiStreamOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L99).

```ts
export type ApiStreamOptions<A extends Api> = A extends keyof ApiOptionsMap ? ApiOptionsMap[A] : ProviderStreamOptions;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ApiOptionsMap`](provider-options.md#symbol-apioptionsmap), [`ProviderStreamOptions`](provider-options.md#symbol-providerstreamoptions).

## Symbol `ClassifierFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L155).

```ts
export type ClassifierFunction<O extends ClassifierOptions = ClassifierOptions> = (model: ClassifierModel<ClassifierApi>, context: ClassifierContext, options?: O) => Promise<ClassifierResult>;
```

Referenced declarations: [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierContext`](message-types.md#symbol-classifiercontext), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ClassifierOptions`](provider-options.md#symbol-classifieroptions), [`ClassifierResult`](message-types.md#symbol-classifierresult).

## Symbol `ClassifierOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L128).

```ts
export interface ClassifierOptions extends ProviderRequestOptions<ClassifierModel<ClassifierApi>> {
	temperature?: number;
	sessionId?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `temperature` | [Source](../../../../packages/ai/src/provider-options.ts#L129) |
| `sessionId` | [Source](../../../../packages/ai/src/provider-options.ts#L130) |

Referenced declarations: [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ProviderRequestOptions`](provider-options.md#symbol-providerrequestoptions).

## Symbol `DeferredCancelOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L85).

```ts
export type DeferredCancelOptions = ProviderRequestOptions<Model<Api>>;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`ProviderRequestOptions`](provider-options.md#symbol-providerrequestoptions).

## Symbol `DeferredFetchOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L82).

```ts
export interface DeferredFetchOptions extends ProviderRequestOptions<Model<Api>> {
	wait?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `wait` | [Source](../../../../packages/ai/src/provider-options.ts#L83) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`ProviderRequestOptions`](provider-options.md#symbol-providerrequestoptions).

## Symbol `FetchFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L48).

```ts
export type FetchFunction = typeof globalThis.fetch;
```

## Symbol `ImagesFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L150).

```ts
export type ImagesFunction<O extends ImagesOptions = ImagesOptions> = (model: ImageModel<ImageApi>, context: ImagesContext, options?: O) => Promise<AssistantImages>;
```

Referenced declarations: [`AssistantImages`](message-types.md#symbol-assistantimages), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ImagesContext`](message-types.md#symbol-imagescontext), [`ImagesOptions`](provider-options.md#symbol-imagesoptions).

## Symbol `ImagesOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L132).

```ts
export interface ImagesOptions extends ProviderRequestOptions<ImageModel<ImageApi>> {
	aspectRatio?: string;
	size?: string;
	sessionId?: string;
	metadata?: Record<string, unknown>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `aspectRatio` | [Source](../../../../packages/ai/src/provider-options.ts#L133) |
| `size` | [Source](../../../../packages/ai/src/provider-options.ts#L134) |
| `sessionId` | [Source](../../../../packages/ai/src/provider-options.ts#L135) |
| `metadata` | [Source](../../../../packages/ai/src/provider-options.ts#L136) |

Referenced declarations: [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ProviderRequestOptions`](provider-options.md#symbol-providerrequestoptions).

## Symbol `ProviderClassifier`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L121).

```ts
export interface ProviderClassifier {
	classify(model: ClassifierModel<ClassifierApi>, context: ClassifierContext, options?: ClassifierOptions): Promise<ClassifierResult>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `classify` | [Source](../../../../packages/ai/src/provider-options.ts#L122) |

Referenced declarations: [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierContext`](message-types.md#symbol-classifiercontext), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ClassifierOptions`](provider-options.md#symbol-classifieroptions), [`ClassifierResult`](message-types.md#symbol-classifierresult).

## Symbol `ProviderEnv`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L46).

```ts
export type ProviderEnv = Record<string, string>;
```

## Symbol `ProviderHeaders`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L47).

```ts
export type ProviderHeaders = Record<string, string | null>;
```

## Symbol `ProviderImages`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L114).

```ts
export interface ProviderImages {
	generateImages(model: ImageModel<ImageApi>, context: ImagesContext, options?: ImagesOptions): Promise<AssistantImages>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `generateImages` | [Source](../../../../packages/ai/src/provider-options.ts#L115) |

Referenced declarations: [`AssistantImages`](message-types.md#symbol-assistantimages), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ImagesContext`](message-types.md#symbol-imagescontext), [`ImagesOptions`](provider-options.md#symbol-imagesoptions).

## Symbol `ProviderImagesOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L138).

```ts
export type ProviderImagesOptions = ImagesOptions & Record<string, unknown>;
```

Referenced declarations: [`ImagesOptions`](provider-options.md#symbol-imagesoptions).

## Symbol `ProviderRequestOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L53).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `identity` | [Source](../../../../packages/ai/src/provider-options.ts#L54) |
| `signal` | [Source](../../../../packages/ai/src/provider-options.ts#L55) |
| `telemetry` | [Source](../../../../packages/ai/src/provider-options.ts#L56) |
| `apiKey` | [Source](../../../../packages/ai/src/provider-options.ts#L57) |
| `fetch` | [Source](../../../../packages/ai/src/provider-options.ts#L58) |
| `env` | [Source](../../../../packages/ai/src/provider-options.ts#L59) |
| `onPayload` | [Source](../../../../packages/ai/src/provider-options.ts#L60) |
| `onResponse` | [Source](../../../../packages/ai/src/provider-options.ts#L62) |
| `headers` | [Source](../../../../packages/ai/src/provider-options.ts#L63) |
| `timeoutMs` | [Source](../../../../packages/ai/src/provider-options.ts#L64) |
| `maxRetries` | [Source](../../../../packages/ai/src/provider-options.ts#L65) |
| `maxRetryDelayMs` | [Source](../../../../packages/ai/src/provider-options.ts#L67) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ClientIdentity`](utils/client-identity.md#symbol-clientidentity), [`FetchFunction`](provider-options.md#symbol-fetchfunction), [`Model`](model-types.md#symbol-model), [`ProviderEnv`](provider-options.md#symbol-providerenv), [`ProviderHeaders`](provider-options.md#symbol-providerheaders), [`ProviderResponse`](provider-options.md#symbol-providerresponse), [`TelemetrySpan`](../telemetry/index.md#symbol-telemetryspan).

## Symbol `ProviderResponse`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L49).

```ts
export interface ProviderResponse {
	status: number;
	headers: Record<string, string>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `status` | [Source](../../../../packages/ai/src/provider-options.ts#L50) |
| `headers` | [Source](../../../../packages/ai/src/provider-options.ts#L51) |

## Symbol `ProviderStreamOptions`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L81).

```ts
export type ProviderStreamOptions = StreamOptions & Record<string, unknown>;
```

Referenced declarations: [`StreamOptions`](provider-options.md#symbol-streamoptions).

## Symbol `ProviderStreams`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L100).

```ts
export interface ProviderStreams {
	stream(model: Model<Api>, context: TranscriptContext, options?: StreamOptions): AssistantMessageEventStream;
	streamSimple(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions): AssistantMessageEventStream;
	fetchDeferred?(model: Model<Api>, handle: DeferredHandle, options?: DeferredFetchOptions): AssistantMessageEventStream;
	cancelDeferred?(model: Model<Api>, handle: DeferredHandle, options?: DeferredCancelOptions): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `stream` | [Source](../../../../packages/ai/src/provider-options.ts#L101) |
| `streamSimple` | [Source](../../../../packages/ai/src/provider-options.ts#L102) |
| `fetchDeferred` | [Source](../../../../packages/ai/src/provider-options.ts#L107) |
| `cancelDeferred` | [Source](../../../../packages/ai/src/provider-options.ts#L112) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`DeferredCancelOptions`](provider-options.md#symbol-deferredcanceloptions), [`DeferredFetchOptions`](provider-options.md#symbol-deferredfetchoptions), [`DeferredHandle`](message-types.md#symbol-deferredhandle), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`StreamOptions`](provider-options.md#symbol-streamoptions), [`TranscriptContext`](message-types.md#symbol-transcriptcontext).

## Symbol `SimpleStreamOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L139).

```ts
export interface SimpleStreamOptions extends StreamOptions {
	toolChoice?: ToolChoice;
	reasoning?: ThinkingLevel;
	deferred?: boolean | {
		window?: "15m" | "1h" | "24h";
	};
	thinkingBudgets?: ThinkingBudgets;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `toolChoice` | [Source](../../../../packages/ai/src/provider-options.ts#L140) |
| `reasoning` | [Source](../../../../packages/ai/src/provider-options.ts#L141) |
| `deferred` | [Source](../../../../packages/ai/src/provider-options.ts#L142) |
| `thinkingBudgets` | [Source](../../../../packages/ai/src/provider-options.ts#L143) |

Referenced declarations: [`StreamOptions`](provider-options.md#symbol-streamoptions), [`ThinkingBudgets`](provider-options.md#symbol-thinkingbudgets), [`ThinkingLevel`](providers/model-schema.md#symbol-thinkinglevel), [`ToolChoice`](provider-options.md#symbol-toolchoice).

## Symbol `StreamFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L145).

```ts
export type StreamFunction<A extends Api = Api, O extends StreamOptions = StreamOptions> = (model: Model<A>, context: TranscriptContext, options?: O) => AssistantMessageEventStream;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`AssistantMessageEventStream`](utils/event-stream.md#symbol-assistantmessageeventstream), [`Model`](model-types.md#symbol-model), [`StreamOptions`](provider-options.md#symbol-streamoptions), [`TranscriptContext`](message-types.md#symbol-transcriptcontext).

## Symbol `StreamOptions`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L69).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onProviderStreamEvent` | [Source](../../../../packages/ai/src/provider-options.ts#L70) |
| `temperature` | [Source](../../../../packages/ai/src/provider-options.ts#L71) |
| `samplingParams` | [Source](../../../../packages/ai/src/provider-options.ts#L72) |
| `maxTokens` | [Source](../../../../packages/ai/src/provider-options.ts#L73) |
| `transport` | [Source](../../../../packages/ai/src/provider-options.ts#L74) |
| `cacheRetention` | [Source](../../../../packages/ai/src/provider-options.ts#L75) |
| `sessionId` | [Source](../../../../packages/ai/src/provider-options.ts#L76) |
| `disableContinuation` | [Source](../../../../packages/ai/src/provider-options.ts#L77) |
| `websocketConnectTimeoutMs` | [Source](../../../../packages/ai/src/provider-options.ts#L78) |
| `metadata` | [Source](../../../../packages/ai/src/provider-options.ts#L79) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`CacheRetention`](providers/model-schema.md#symbol-cacheretention), [`Model`](model-types.md#symbol-model), [`ProviderRequestOptions`](provider-options.md#symbol-providerrequestoptions), [`SamplingParams`](model-types.md#symbol-samplingparams), [`Transport`](provider-options.md#symbol-transport).

## Symbol `ThinkingBudgets`

Kind: interface.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L39).

```ts
export interface ThinkingBudgets {
	minimal?: number;
	low?: number;
	medium?: number;
	high?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `minimal` | [Source](../../../../packages/ai/src/provider-options.ts#L40) |
| `low` | [Source](../../../../packages/ai/src/provider-options.ts#L41) |
| `medium` | [Source](../../../../packages/ai/src/provider-options.ts#L42) |
| `high` | [Source](../../../../packages/ai/src/provider-options.ts#L43) |

## Symbol `ToolChoice`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L38).

```ts
export type ToolChoice = "auto" | "none";
```

## Symbol `Transport`

Kind: type.

[Source declaration](../../../../packages/ai/src/provider-options.ts#L45).

```ts
export type Transport = "sse" | "websocket" | "websocket-cached" | "auto";
```
