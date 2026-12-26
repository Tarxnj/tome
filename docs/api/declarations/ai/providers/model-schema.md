# packages/ai/src/providers/model-schema.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/model-schema.ts`](../../../../../packages/ai/src/providers/model-schema.ts).

## Symbol `CACHE_RETENTIONS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L6).

```ts
declare const CACHE_RETENTIONS: readonly ["none", "short", "long"];
```

## Symbol `CacheRetention`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L71).

```ts
export type CacheRetention = Static<typeof CacheRetentionSchema>;
```

Referenced declarations: [`CacheRetentionSchema`](model-schema.md#symbol-cacheretentionschema).

## Symbol `CacheRetentionSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L11).

```ts
declare const CacheRetentionSchema: Type.TEnum<["none", "short", "long"]>;
```

## Symbol `MODEL_INPUT_MODALITIES`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L5).

```ts
declare const MODEL_INPUT_MODALITIES: readonly ["text", "image"];
```

## Symbol `MODEL_PROMPT_CACHE_RETENTIONS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L7).

```ts
declare const MODEL_PROMPT_CACHE_RETENTIONS: readonly ["short", "long"];
```

## Symbol `MODEL_THINKING_LEVELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L4).

```ts
declare const MODEL_THINKING_LEVELS: readonly ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
```

## Symbol `ModelCost`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L75).

```ts
export type ModelCost = Static<typeof ModelCostSchema>;
```

Referenced declarations: [`ModelCostSchema`](model-schema.md#symbol-modelcostschema).

## Symbol `ModelCostRates`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L73).

```ts
export type ModelCostRates = Static<typeof ModelCostRatesSchema>;
```

Referenced declarations: [`ModelCostRatesSchema`](model-schema.md#symbol-modelcostratesschema).

## Symbol `ModelCostRatesSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L29).

```ts
declare const ModelCostRatesSchema: Type.TObject<{
	input: Type.TNumber;
	output: Type.TNumber;
	cacheRead: Type.TNumber;
	cacheWrite: Type.TNumber;
}>;
```

## Symbol `ModelCostSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L34).

```ts
declare const ModelCostSchema: Type.TObject<{
	input: Type.TNumber;
	output: Type.TNumber;
	cacheRead: Type.TNumber;
	cacheWrite: Type.TNumber;
	imageOutput: Type.TOptional<Type.TNumber>;
	tiers: Type.TOptional<Type.TArray<Type.TObject<{
		input: Type.TNumber;
		output: Type.TNumber;
		cacheRead: Type.TNumber;
		cacheWrite: Type.TNumber;
		inputTokensAbove: Type.TNumber;
	}>>>;
}>;
```

## Symbol `ModelCostTier`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L74).

```ts
export type ModelCostTier = Static<typeof ModelCostTierSchema>;
```

Referenced declarations: [`ModelCostTierSchema`](model-schema.md#symbol-modelcosttierschema).

## Symbol `ModelCostTierSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L30).

```ts
declare const ModelCostTierSchema: Type.TObject<{
	input: Type.TNumber;
	output: Type.TNumber;
	cacheRead: Type.TNumber;
	cacheWrite: Type.TNumber;
	inputTokensAbove: Type.TNumber;
}>;
```

## Symbol `ModelImageInputLimits`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L77).

```ts
export type ModelImageInputLimits = Static<typeof ModelImageInputLimitsSchema>;
```

Referenced declarations: [`ModelImageInputLimitsSchema`](model-schema.md#symbol-modelimageinputlimitsschema).

## Symbol `ModelImageInputLimitsSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L51).

```ts
declare const ModelImageInputLimitsSchema: Type.TObject<{
	resize: Type.TOptional<Type.TObject<{
		maxWidth: Type.TOptional<Type.TInteger>;
		maxHeight: Type.TOptional<Type.TInteger>;
		maxBytes: Type.TOptional<Type.TInteger>;
		jpegQuality: Type.TOptional<Type.TInteger>;
	}>>;
	maxPerMessage: Type.TOptional<Type.TInteger>;
	maxPerRequest: Type.TOptional<Type.TInteger>;
}>;
```

## Symbol `ModelImageResizeOptions`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L76).

```ts
export type ModelImageResizeOptions = Static<typeof ModelImageResizeOptionsSchema>;
```

Referenced declarations: [`ModelImageResizeOptionsSchema`](model-schema.md#symbol-modelimageresizeoptionsschema).

## Symbol `ModelImageResizeOptionsSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L45).

```ts
declare const ModelImageResizeOptionsSchema: Type.TObject<{
	maxWidth: Type.TOptional<Type.TInteger>;
	maxHeight: Type.TOptional<Type.TInteger>;
	maxBytes: Type.TOptional<Type.TInteger>;
	jpegQuality: Type.TOptional<Type.TInteger>;
}>;
```

## Symbol `ModelInputLimits`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L78).

```ts
export type ModelInputLimits = Static<typeof ModelInputLimitsSchema>;
```

Referenced declarations: [`ModelInputLimitsSchema`](model-schema.md#symbol-modelinputlimitsschema).

## Symbol `ModelInputLimitsSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L61).

```ts
declare const ModelInputLimitsSchema: Type.TObject<{
	maxRequestBytes: Type.TOptional<Type.TInteger>;
	images: Type.TOptional<Type.TObject<{
		resize: Type.TOptional<Type.TObject<{
			maxWidth: Type.TOptional<Type.TInteger>;
			maxHeight: Type.TOptional<Type.TInteger>;
			maxBytes: Type.TOptional<Type.TInteger>;
			jpegQuality: Type.TOptional<Type.TInteger>;
		}>>;
		maxPerMessage: Type.TOptional<Type.TInteger>;
		maxPerRequest: Type.TOptional<Type.TInteger>;
	}>>;
}>;
```

## Symbol `ModelInputModality`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L70).

```ts
export type ModelInputModality = Static<typeof ModelInputModalitySchema>;
```

Referenced declarations: [`ModelInputModalitySchema`](model-schema.md#symbol-modelinputmodalityschema).

## Symbol `ModelInputModalitySchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L10).

```ts
declare const ModelInputModalitySchema: Type.TEnum<["text", "image"]>;
```

## Symbol `ModelPromptCache`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L72).

```ts
export type ModelPromptCache = Static<typeof ModelPromptCacheSchema>;
```

Referenced declarations: [`ModelPromptCacheSchema`](model-schema.md#symbol-modelpromptcacheschema).

## Symbol `ModelPromptCacheSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L19).

```ts
declare const ModelPromptCacheSchema: Type.TObject<{
	long: Type.TOptional<Type.TNumber>;
	short: Type.TOptional<Type.TNumber>;
}>;
```

## Symbol `ModelThinkingLevel`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L68).

```ts
export type ModelThinkingLevel = Static<typeof ModelThinkingLevelSchema>;
```

Referenced declarations: [`ModelThinkingLevelSchema`](model-schema.md#symbol-modelthinkinglevelschema).

## Symbol `ModelThinkingLevelSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L9).

```ts
declare const ModelThinkingLevelSchema: Type.TEnum<["off", "minimal", "low", "medium", "high", "xhigh", "max"]>;
```

## Symbol `THINKING_LEVELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L3).

```ts
declare const THINKING_LEVELS: readonly ["minimal", "low", "medium", "high", "xhigh", "max"];
```

## Symbol `ThinkingLevel`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L67).

```ts
export type ThinkingLevel = Static<typeof ThinkingLevelSchema>;
```

Referenced declarations: [`ThinkingLevelSchema`](model-schema.md#symbol-thinkinglevelschema).

## Symbol `ThinkingLevelMap`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L69).

```ts
export type ThinkingLevelMap = Static<typeof ThinkingLevelMapSchema>;
```

Referenced declarations: [`ThinkingLevelMapSchema`](model-schema.md#symbol-thinkinglevelmapschema).

## Symbol `ThinkingLevelMapSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L12).

```ts
declare const ThinkingLevelMapSchema: Type.TObject<{
	high: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	low: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	max: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	medium: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	minimal: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	off: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
	xhigh: Type.TOptional<Type.TUnion<[Type.TString, Type.TNull]>>;
}>;
```

## Symbol `ThinkingLevelSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L8).

```ts
declare const ThinkingLevelSchema: Type.TEnum<["minimal", "low", "medium", "high", "xhigh", "max"]>;
```

## Symbol `UsageSchema`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/model-schema.ts#L81).

```ts
declare const UsageSchema: Type.TObject<{
	input: Type.TNumber;
	output: Type.TNumber;
	cacheRead: Type.TNumber;
	cacheWrite: Type.TNumber;
	totalTokens: Type.TNumber;
	cacheWrite1h: Type.TOptional<Type.TNumber>;
	reasoning: Type.TOptional<Type.TNumber>;
	imageOutput: Type.TOptional<Type.TNumber>;
	cost: Type.TObject<{
		input: Type.TNumber;
		output: Type.TNumber;
		cacheRead: Type.TNumber;
		cacheWrite: Type.TNumber;
		total: Type.TNumber;
		totalFromProvider: Type.TOptional<Type.TBoolean>;
	}>;
}>;
```
