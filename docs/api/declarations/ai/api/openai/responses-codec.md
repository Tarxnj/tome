# packages/ai/src/api/openai/responses-codec.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/openai/responses-codec.ts`](../../../../../../packages/ai/src/api/openai/responses-codec.ts).

## Symbol `ConvertResponsesMessagesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L65).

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
| `grammarToolInputProperties` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L66) |
| `supportsMidConvoSystemMessages` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L67) |
| `supportsAdditionalTools` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L68) |
| `supportsToolSearch` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L69) |
| `toolOptions` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L70) |
| `configurationUpdateEffort` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L71) |

Referenced declarations: [`ConvertResponsesToolsOptions`](responses-codec.md#symbol-convertresponsestoolsoptions).

## Symbol `ConvertResponsesToolsOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L59).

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
| `strict` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L60) |
| `supportsStrictMode` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L61) |
| `supportsOpenAIGrammarTools` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L62) |
| `toolSearchResult` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L63) |

## Symbol `OpenAIResponsesStreamOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L46).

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
| `onProviderStreamEvent` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L47) |
| `serviceTier` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L48) |
| `grammarToolInputProperties` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L49) |
| `resolveServiceTier` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L50) |
| `applyServiceTierPricing` | [Source](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L54) |

Referenced declarations: [`StreamOptions`](../../provider-options.md#symbol-streamoptions), [`Usage`](../../message-types.md#symbol-usage).

## Symbol `convertResponsesMessages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L160).

```ts
export declare function convertResponsesMessages<A extends Api>(model: Model<A>, context: TranscriptContext, allowedToolCallProviders: ReadonlySet<string>, options?: ConvertResponsesMessagesOptions): ResponseInput;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`ConvertResponsesMessagesOptions`](responses-codec.md#symbol-convertresponsesmessagesoptions), [`Model`](../../model-types.md#symbol-model), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).

## Symbol `convertResponsesTools`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L122).

```ts
export declare function convertResponsesTools(tools: readonly Tool[], options?: ConvertResponsesToolsOptions): (CustomTool | FunctionTool)[];
```

Referenced declarations: [`ConvertResponsesToolsOptions`](responses-codec.md#symbol-convertresponsestoolsoptions), [`Tool`](../../message-types.md#symbol-tool).

## Symbol `getResponsesToolSupport`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L152).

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

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L723).

```ts
export declare function payloadSlots(...keys: string[]): {
	[k: string]: undefined;
};
```

## Symbol `prepareResponsesPrompt`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L169).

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

[Source declaration](../../../../../../packages/ai/src/api/openai/responses-codec.ts#L391).

```ts
export declare function processResponsesStream<A extends Api>(events: AsyncIterable<ResponseStreamEvent>, output: AssistantMessage, stream: AssistantMessageEventStream, model: Model<A>, options?: OpenAIResponsesStreamOptions): Promise<void>;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`AssistantMessageEventStream`](../../utils/event-stream.md#symbol-assistantmessageeventstream), [`Model`](../../model-types.md#symbol-model), [`OpenAIResponsesStreamOptions`](responses-codec.md#symbol-openairesponsesstreamoptions).
