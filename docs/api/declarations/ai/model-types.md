# packages/ai/src/model-types.ts

[API index](../../README.md)

Source: [`packages/ai/src/model-types.ts`](../../../../packages/ai/src/model-types.ts).

## Symbol `AnyModel`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L194).

```ts
export type AnyModel = ModelTypeMap[ModelType];
```

Referenced declarations: [`ModelType`](model-types.md#symbol-modeltype), [`ModelTypeMap`](model-types.md#symbol-modeltypemap).

## Symbol `Api`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L61).

```ts
export type Api = KnownApi | (string & {});
```

Referenced declarations: [`KnownApi`](model-types.md#symbol-knownapi).

## Symbol `BaseModel`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L141).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `rank` | [Source](../../../../packages/ai/src/model-types.ts#L143) |
| `label` | [Source](../../../../packages/ai/src/model-types.ts#L145) |
| `id` | [Source](../../../../packages/ai/src/model-types.ts#L146) |
| `name` | [Source](../../../../packages/ai/src/model-types.ts#L147) |
| `api` | [Source](../../../../packages/ai/src/model-types.ts#L148) |
| `provider` | [Source](../../../../packages/ai/src/model-types.ts#L149) |
| `baseUrl` | [Source](../../../../packages/ai/src/model-types.ts#L150) |
| `input` | [Source](../../../../packages/ai/src/model-types.ts#L151) |
| `inputLimits` | [Source](../../../../packages/ai/src/model-types.ts#L152) |
| `cost` | [Source](../../../../packages/ai/src/model-types.ts#L153) |
| `headers` | [Source](../../../../packages/ai/src/model-types.ts#L154) |

Referenced declarations: [`ModelCost`](providers/model-schema.md#symbol-modelcost), [`ModelInputLimits`](providers/model-schema.md#symbol-modelinputlimits), [`ModelInputModality`](providers/model-schema.md#symbol-modelinputmodality), [`ProviderId`](model-types.md#symbol-providerid).

## Symbol `ChatCompatibility`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L156).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `"openai-completions"` | [Source](../../../../packages/ai/src/model-types.ts#L157) |
| `"openai-responses"` | [Source](../../../../packages/ai/src/model-types.ts#L158) |
| `"azure-openai-responses"` | [Source](../../../../packages/ai/src/model-types.ts#L159) |
| `"openai-codex-responses"` | [Source](../../../../packages/ai/src/model-types.ts#L160) |
| `"anthropic-messages"` | [Source](../../../../packages/ai/src/model-types.ts#L161) |
| `"bedrock-converse-stream"` | [Source](../../../../packages/ai/src/model-types.ts#L162) |
| `"mistral-conversations"` | [Source](../../../../packages/ai/src/model-types.ts#L163) |
| `"google-generative-ai"` | [Source](../../../../packages/ai/src/model-types.ts#L164) |
| `"google-vertex"` | [Source](../../../../packages/ai/src/model-types.ts#L165) |

Referenced declarations: [`AnthropicMessagesCompat`](providers/compat-schema.md#symbol-anthropicmessagescompat), [`BedrockCompat`](providers/compat-schema.md#symbol-bedrockcompat), [`GoogleCompat`](providers/compat-schema.md#symbol-googlecompat), [`MistralConversationsCompat`](providers/compat-schema.md#symbol-mistralconversationscompat), [`OpenAICompletionsCompat`](providers/compat-schema.md#symbol-openaicompletionscompat), [`OpenAIResponsesCompat`](providers/compat-schema.md#symbol-openairesponsescompat).

## Symbol `ClassifierApi`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L70).

```ts
export type ClassifierApi = KnownClassifierApi | (string & {});
```

Referenced declarations: [`KnownClassifierApi`](model-types.md#symbol-knownclassifierapi).

## Symbol `ClassifierModel`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L183).

```ts
export interface ClassifierModel<A extends ClassifierApi> extends BaseModel<A> {
	type: "classifier";
	contextWindow: number;
	compat?: A extends "typesafe-system-one" | "cloudflare-workers-ai-system-one" ? SystemOneCompat : never;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/model-types.ts#L184) |
| `contextWindow` | [Source](../../../../packages/ai/src/model-types.ts#L185) |
| `compat` | [Source](../../../../packages/ai/src/model-types.ts#L186) |

Referenced declarations: [`BaseModel`](model-types.md#symbol-basemodel), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`SystemOneCompat`](providers/compat-schema.md#symbol-systemonecompat).

## Symbol `ImageApi`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L63).

```ts
export type ImageApi = KnownImageApi | (string & {});
```

Referenced declarations: [`KnownImageApi`](model-types.md#symbol-knownimageapi).

## Symbol `ImageContent`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L135).

```ts
export interface ImageContent {
	type: "image";
	data: string;
	mimeType: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/model-types.ts#L136) |
| `data` | [Source](../../../../packages/ai/src/model-types.ts#L137) |
| `mimeType` | [Source](../../../../packages/ai/src/model-types.ts#L138) |

## Symbol `ImageModel`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L179).

```ts
export interface ImageModel<A extends ImageApi> extends BaseModel<A> {
	type: "image";
	output: ("text" | "image")[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/model-types.ts#L180) |
| `output` | [Source](../../../../packages/ai/src/model-types.ts#L181) |

Referenced declarations: [`BaseModel`](model-types.md#symbol-basemodel), [`ImageApi`](model-types.md#symbol-imageapi).

## Symbol `KnownApi`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L49).

```ts
export type KnownApi = "openai-completions" | "mistral-conversations" | "openai-responses" | "azure-openai-responses" | "openai-codex-responses" | "anthropic-messages" | "bedrock-converse-stream" | "google-generative-ai" | "google-interactions" | "google-vertex" | "tome-messages";
```

## Symbol `KnownClassifierApi`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L64).

```ts
export type KnownClassifierApi = "tome-decision" | "typesafe-system-one" | "cloudflare-workers-ai-system-one" | "llama-cpp-classify" | "openai-decisions";
```

## Symbol `KnownImageApi`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L62).

```ts
export type KnownImageApi = "openrouter-chat-images" | "openrouter-images" | "tome-image";
```

## Symbol `KnownProvider`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L71).

```ts
export type KnownProvider = "amazon-bedrock" | "ant-ling" | "anthropic" | "google" | "google-ai-ultra" | "google-vertex" | "openai" | "azure" | "openai-codex" | "typesafe" | "nvidia" | "deepseek" | "github-copilot" | "xai" | "groq" | "cerebras" | "openrouter" | "vercel-ai-gateway" | "zai" | "zai-coding-cn" | "mistral" | "minimax" | "minimax-cn" | "moonshotai" | "moonshotai-cn" | "huggingface" | "fireworks" | "together" | "baseten" | "opencode" | "opencode-go" | "kimi-coding" | "meta" | "cloudflare-workers-ai" | "cloudflare-ai-gateway" | "qwen-token-plan" | "qwen-token-plan-cn" | "qwen-token-plan-individual" | "qwen-token-plan-individual-cn" | "xiaomi" | "xiaomi-token-plan-cn" | "xiaomi-token-plan-ams" | "xiaomi-token-plan-sgp";
```

## Symbol `Model`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L168).

```ts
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
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/model-types.ts#L169) |
| `reasoning` | [Source](../../../../packages/ai/src/model-types.ts#L170) |
| `thinkingLevelMap` | [Source](../../../../packages/ai/src/model-types.ts#L171) |
| `promptCache` | [Source](../../../../packages/ai/src/model-types.ts#L172) |
| `contextWindow` | [Source](../../../../packages/ai/src/model-types.ts#L173) |
| `maxTokens` | [Source](../../../../packages/ai/src/model-types.ts#L174) |
| `samplingParams` | [Source](../../../../packages/ai/src/model-types.ts#L175) |
| `samplingParamsByThinkingLevel` | [Source](../../../../packages/ai/src/model-types.ts#L176) |
| `compat` | [Source](../../../../packages/ai/src/model-types.ts#L177) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`BaseModel`](model-types.md#symbol-basemodel), [`ChatCompatibility`](model-types.md#symbol-chatcompatibility), [`ModelPromptCache`](providers/model-schema.md#symbol-modelpromptcache), [`SamplingParams`](model-types.md#symbol-samplingparams), [`SamplingParamsByThinkingLevel`](model-types.md#symbol-samplingparamsbythinkinglevel), [`ThinkingLevelMap`](providers/model-schema.md#symbol-thinkinglevelmap).

## Symbol `ModelType`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L193).

```ts
export type ModelType = keyof ModelTypeMap;
```

Referenced declarations: [`ModelTypeMap`](model-types.md#symbol-modeltypemap).

## Symbol `ModelTypeMap`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L188).

```ts
export interface ModelTypeMap {
	chat: Model<Api>;
	image: ImageModel<ImageApi>;
	classifier: ClassifierModel<ClassifierApi>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `chat` | [Source](../../../../packages/ai/src/model-types.ts#L189) |
| `image` | [Source](../../../../packages/ai/src/model-types.ts#L190) |
| `classifier` | [Source](../../../../packages/ai/src/model-types.ts#L191) |

Referenced declarations: [`Api`](model-types.md#symbol-api), [`ClassifierApi`](model-types.md#symbol-classifierapi), [`ClassifierModel`](model-types.md#symbol-classifiermodel), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`Model`](model-types.md#symbol-model).

## Symbol `ProviderId`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L115).

```ts
export type ProviderId = KnownProvider | string;
```

Referenced declarations: [`KnownProvider`](model-types.md#symbol-knownprovider).

## Symbol `SamplingParams`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L116).

```ts
export type SamplingParams = Record<string, unknown>;
```

## Symbol `SamplingParamsByThinkingLevel`

Kind: type.

[Source declaration](../../../../packages/ai/src/model-types.ts#L117).

```ts
export type SamplingParamsByThinkingLevel = Partial<Record<ModelThinkingLevel, SamplingParams>>;
```

Referenced declarations: [`ModelThinkingLevel`](providers/model-schema.md#symbol-modelthinkinglevel), [`SamplingParams`](model-types.md#symbol-samplingparams).

## Symbol `TextContent`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L124).

```ts
export interface TextContent {
	type: "text";
	text: string;
	textSignature?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/model-types.ts#L125) |
| `text` | [Source](../../../../packages/ai/src/model-types.ts#L126) |
| `textSignature` | [Source](../../../../packages/ai/src/model-types.ts#L127) |

## Symbol `TextSignatureV1`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L119).

```ts
export interface TextSignatureV1 {
	v: 1;
	id: string;
	phase?: "commentary" | "final_answer";
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `v` | [Source](../../../../packages/ai/src/model-types.ts#L120) |
| `id` | [Source](../../../../packages/ai/src/model-types.ts#L121) |
| `phase` | [Source](../../../../packages/ai/src/model-types.ts#L122) |

## Symbol `ThinkingContent`

Kind: interface.

[Source declaration](../../../../packages/ai/src/model-types.ts#L129).

```ts
export interface ThinkingContent {
	type: "thinking";
	thinking: string;
	thinkingSignature?: string;
	redacted?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../packages/ai/src/model-types.ts#L130) |
| `thinking` | [Source](../../../../packages/ai/src/model-types.ts#L131) |
| `thinkingSignature` | [Source](../../../../packages/ai/src/model-types.ts#L132) |
| `redacted` | [Source](../../../../packages/ai/src/model-types.ts#L133) |
