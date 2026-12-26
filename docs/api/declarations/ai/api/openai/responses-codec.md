# packages/ai/src/api/openai/responses-codec.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/openai/responses-codec.ts`](../../../../../../packages/ai/src/api/openai/responses-codec.ts).

## Symbol `ConvertResponsesMessagesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L66).

```ts
export interface ConvertResponsesMessagesOptions {
	grammarToolInputProperties?: ReadonlyMap<string, string>;
	supportsMidConvoSystemMessages?: boolean;
	supportsAdditionalTools?: boolean;
	supportsToolSearch?: boolean;
	toolOptions?: ConvertResponsesToolsOptions;
	configurationUpdateEffort?: string | undefined;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `grammarToolInputProperties` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L67) |
| `supportsMidConvoSystemMessages` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L68) |
| `supportsAdditionalTools` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L69) |
| `supportsToolSearch` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L70) |
| `toolOptions` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L71) |
| `configurationUpdateEffort` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L72) |

Referenced declarations: [`ConvertResponsesToolsOptions`](responses-codec.md#symbol-convertresponsestoolsoptions).

## Symbol `ConvertResponsesToolsOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L60).

```ts
export interface ConvertResponsesToolsOptions {
	strict?: boolean | null;
	supportsStrictMode?: boolean;
	supportsOpenAIGrammarTools?: boolean;
	toolSearchResult?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `strict` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L61) |
| `supportsStrictMode` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L62) |
| `supportsOpenAIGrammarTools` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L63) |
| `toolSearchResult` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L64) |

## Symbol `OpenAIResponsesStreamOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L47).

```ts
export interface OpenAIResponsesStreamOptions {
	onProviderStreamEvent?: StreamOptions["onProviderStreamEvent"];
	serviceTier?: ResponseCreateParamsStreaming["service_tier"];
	grammarToolInputProperties?: ReadonlyMap<string, string>;
	resolveServiceTier?: (responseServiceTier: ResponseCreateParamsStreaming["service_tier"] | undefined, requestServiceTier: ResponseCreateParamsStreaming["service_tier"] | undefined) => ResponseCreateParamsStreaming["service_tier"] | undefined;
	applyServiceTierPricing?: (usage: Usage, serviceTier: ResponseCreateParamsStreaming["service_tier"] | undefined) => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `onProviderStreamEvent` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L48) |
| `serviceTier` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L49) |
| `grammarToolInputProperties` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L50) |
| `resolveServiceTier` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L51) |
| `applyServiceTierPricing` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L55) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions), [`Usage`](../../message-types.md#symbol-usage).

## Symbol `convertResponsesMessages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L166).

```ts
export declare function convertResponsesMessages<A extends Api>(model: Model<A>, context: TranscriptContext, allowedToolCallProviders: ReadonlySet<string>, options?: ConvertResponsesMessagesOptions): ResponseInput;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`ConvertResponsesMessagesOptions`](responses-codec.md#symbol-convertresponsesmessagesoptions), [`Model`](../../model-types.md#symbol-model), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).

## Symbol `convertResponsesTools`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L123).

```ts
export declare function convertResponsesTools(tools: readonly Tool[], options?: ConvertResponsesToolsOptions): (CustomTool | FunctionTool)[];
```

Referenced declarations: [`ConvertResponsesToolsOptions`](responses-codec.md#symbol-convertresponsestoolsoptions), [`Tool`](../../message-types.md#symbol-tool).

## Symbol `getResponsesToolSupport`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L158).

```ts
export declare function getResponsesToolSupport(options: {
	supportsMidConvoSystemMessages?: boolean;
	supportsAdditionalTools?: boolean;
	supportsToolSearch?: boolean;
}): TranscriptToolSupport;
```

Referenced declarations: [`TranscriptToolSupport`](../../utils/transcript.md#symbol-transcripttoolsupport).

## Symbol `payloadSlots`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L768).

```ts
export declare function payloadSlots(...keys: string[]): {
	[k: string]: undefined;
};
```

## Symbol `prepareResponsesPrompt`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L175).

```ts
export declare function prepareResponsesPrompt<A extends Api>(model: Model<A>, context: TranscriptContext, allowedToolCallProviders: ReadonlySet<string>, options?: ConvertResponsesMessagesOptions & {
	effortBaseline?: "initial";
}): {
	requestTools: (CustomTool | FunctionTool)[];
	input: ResponseInput;
	requestEffortBaseline: string | undefined;
};
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`ConvertResponsesMessagesOptions`](responses-codec.md#symbol-convertresponsesmessagesoptions), [`Model`](../../model-types.md#symbol-model), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).

## Symbol `processResponsesStream`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L400).

```ts
export declare function processResponsesStream<A extends Api>(events: AsyncIterable<ResponseStreamEvent>, output: AssistantMessage, stream: AssistantMessageEventStream, model: Model<A>, options?: OpenAIResponsesStreamOptions): Promise<void>;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`AssistantMessageEventStream`](../../utils/event-stream.md#symbol-assistantmessageeventstream), [`Model`](../../model-types.md#symbol-model), [`OpenAIResponsesStreamOptions`](responses-codec.md#symbol-openairesponsesstreamoptions).

## Symbol `responseEffort`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L154).

```ts
export declare function responseEffort(value: string): {
	effort: NonNullable<import("openai/resources/shared.js").ReasoningEffort | undefined>;
};
```
