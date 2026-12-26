# packages/ai/src/api/google/protocol.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/google/protocol.ts`](../../../../../../packages/ai/src/api/google/protocol.ts).

## Symbol `GoogleApi`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L30).

```ts
type GoogleApi = "google-generative-ai" | "google-vertex";
```

## Symbol `convertMessages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L128).

```ts
export declare function convertMessages<T extends GoogleApi>(model: Model<T>, context: TranscriptContext): Content[];
```

Referenced declarations: [`GoogleApi`](protocol.md#symbol-googleapi), [`Model`](../../model-types.md#symbol-model), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).

## Symbol `convertTools`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L303).

```ts
export declare function convertTools(tools: Tool[], useParameters?: boolean, supportsStrictMode?: boolean): {
	functionDeclarations: Record<string, unknown>[];
}[] | undefined;
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool).

## Symbol `formatGooglePromptBlockError`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L51).

```ts
export declare function formatGooglePromptBlockError(providerName: string, feedback: GenerateContentResponsePromptFeedback): string;
```

## Symbol `getDisabledGoogleThinkingConfig`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L109).

```ts
export declare function getDisabledGoogleThinkingConfig<T extends GoogleApi>(model: Model<T>): ThinkingConfig;
```

Referenced declarations: [`GoogleApi`](protocol.md#symbol-googleapi), [`Model`](../../model-types.md#symbol-model).

## Symbol `getGoogleBudget`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L32).

```ts
export declare function getGoogleBudget<T extends GoogleApi>(model: Model<T>, resolvedLevel: ResolvedGoogleThinkingLevel, customBudgets?: ThinkingBudgets): number;
```

Referenced declarations: [`GoogleApi`](protocol.md#symbol-googleapi), [`Model`](../../model-types.md#symbol-model), [`ResolvedGoogleThinkingLevel`](../shared/options.md#symbol-resolvedgooglethinkinglevel), [`ThinkingBudgets`](../../provider-options.md#symbol-thinkingbudgets).

## Symbol `isThinkingPart`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L115).

```ts
export declare function isThinkingPart(part: Pick<Part, "thought" | "thoughtSignature">): boolean;
```

## Symbol `mapStopReason`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L351).

```ts
export declare function mapStopReason(reason: FinishReason): StopReason;
```

Referenced declarations: [`StopReason`](../../message-types.md#symbol-stopreason).

## Symbol `mapToolChoice`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L330).

```ts
export declare function mapToolChoice(choice: string): FunctionCallingConfigMode;
```

## Symbol `requiresToolCallId`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L125).

```ts
export declare function requiresToolCallId(modelId: string): boolean;
```

## Symbol `resolveGoogleFunctionCallingMode`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L337).

```ts
export declare function resolveGoogleFunctionCallingMode(tools: Tool[], toolChoice: string | undefined, supportsStrictMode: boolean): FunctionCallingConfigMode | undefined;
```

Referenced declarations: [`Tool`](../../message-types.md#symbol-tool).

## Symbol `resolveGoogleThinkingLevel`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L66).

```ts
export declare function resolveGoogleThinkingLevel<T extends GoogleApi | "google-interactions">(model: Model<T>, level: ThinkingLevel): ResolvedGoogleThinkingLevel;
```

Referenced declarations: [`GoogleApi`](protocol.md#symbol-googleapi), [`Model`](../../model-types.md#symbol-model), [`ResolvedGoogleThinkingLevel`](../shared/options.md#symbol-resolvedgooglethinkinglevel), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `retainThoughtSignature`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L118).

```ts
export declare function retainThoughtSignature(existing: string | undefined, incoming: string | undefined): string | undefined;
```

## Symbol `retryGoogleRequest`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L386).

```ts
export declare function retryGoogleRequest<T>(request: () => Promise<T>, model: Model<Api>, options?: Pick<StreamOptions, "maxRetries" | "maxRetryDelayMs" | "signal" | "onResponse">): Promise<T>;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`Model`](../../model-types.md#symbol-model), [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `supportsGoogleStrictToolSampling`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L327).

```ts
export declare function supportsGoogleStrictToolSampling<T extends GoogleApi>(model: Model<T>): boolean;
```

Referenced declarations: [`GoogleApi`](protocol.md#symbol-googleapi), [`Model`](../../model-types.md#symbol-model).

## Symbol `toGoogleSdkThinkingLevel`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L106).

```ts
export declare function toGoogleSdkThinkingLevel(level: GoogleApiThinkingLevel): SdkLevel;
```

Referenced declarations: [`GoogleApiThinkingLevel`](../shared/options.md#symbol-googleapithinkinglevel).

## Symbol `toGoogleThinkingLevel`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L102).

```ts
export declare function toGoogleThinkingLevel(level: ResolvedGoogleThinkingLevel): GoogleApiThinkingLevel;
```

Referenced declarations: [`GoogleApiThinkingLevel`](../shared/options.md#symbol-googleapithinkinglevel), [`ResolvedGoogleThinkingLevel`](../shared/options.md#symbol-resolvedgooglethinkinglevel).

## Symbol `usesGoogleThinkingLevel`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/protocol.ts#L92).

```ts
export declare function usesGoogleThinkingLevel<T extends GoogleApi>(model: Model<T>): boolean;
```

Referenced declarations: [`GoogleApi`](protocol.md#symbol-googleapi), [`Model`](../../model-types.md#symbol-model).
