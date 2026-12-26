# packages/ai/src/api/shared/simple-options.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/simple-options.ts`](../../../../../../packages/ai/src/api/shared/simple-options.ts).

## Symbol `BaseOptions`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L34).

```ts
type BaseOptions = StreamOptions & Pick<SimpleStreamOptions, "toolChoice">;
```

Referenced declarations: [`SimpleStreamOptions`](../../provider-options.md#symbol-simplestreamoptions), [`StreamOptions`](../../provider-options.md#symbol-streamoptions).

## Symbol `BudgetLevel`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L84).

```ts
type BudgetLevel = Exclude<ThinkingLevel, "xhigh" | "max">;
```

Referenced declarations: [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `DEFAULT_THINKING_BUDGETS`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L78).

```ts
declare const DEFAULT_THINKING_BUDGETS: Required<ThinkingBudgets>;
```

Referenced declarations: [`ThinkingBudgets`](../../provider-options.md#symbol-thinkingbudgets).

## Symbol `MIN_ANSWER_TOKENS`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L77).

```ts
declare const MIN_ANSWER_TOKENS = 1024;
```

## Symbol `adjustMaxTokensForThinking`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L97).

```ts
export declare function adjustMaxTokensForThinking(baseMaxTokens: number | undefined, modelMaxTokens: number, level: ThinkingLevel, customBudgets?: ThinkingBudgets): {
	maxTokens: number;
	thinkingBudget: number;
};
```

Referenced declarations: [`ThinkingBudgets`](../../provider-options.md#symbol-thinkingbudgets), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `buildBaseOptions`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L35).

```ts
export declare function buildBaseOptions(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions, apiKey?: string): BaseOptions;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`BaseOptions`](simple-options.md#symbol-baseoptions), [`Model`](../../model-types.md#symbol-model), [`SimpleStreamOptions`](../../provider-options.md#symbol-simplestreamoptions), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).

## Symbol `clampMaxTokensToContext`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L14).

```ts
export declare function clampMaxTokensToContext(model: Model<Api>, context: TranscriptContext, maxTokens: number): number;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`Model`](../../model-types.md#symbol-model), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).

## Symbol `clampReasoning`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L85).

```ts
export declare function clampReasoning(level: ThinkingLevel): BudgetLevel;

export declare function clampReasoning(level: ThinkingLevel | undefined): BudgetLevel | undefined;
```

Referenced declarations: [`BudgetLevel`](simple-options.md#symbol-budgetlevel), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).

## Symbol `clampThinkingBudgetToAnswerRoom`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L94).

```ts
export declare function clampThinkingBudgetToAnswerRoom(budget: number, ceiling: number): number;
```

## Symbol `resolveSamplingParams`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L23).

```ts
export declare function resolveSamplingParams(model: Model<Api>, level: ModelThinkingLevel, requestParams?: SamplingParams): SamplingParams | undefined;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`Model`](../../model-types.md#symbol-model), [`ModelThinkingLevel`](../../providers/model-schema.md#symbol-modelthinkinglevel), [`SamplingParams`](../../model-types.md#symbol-samplingparams).

## Symbol `thinkingBudgetForLevel`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/simple-options.ts#L90).

```ts
export declare function thinkingBudgetForLevel(level: ThinkingLevel, customBudgets?: ThinkingBudgets): number;
```

Referenced declarations: [`ThinkingBudgets`](../../provider-options.md#symbol-thinkingbudgets), [`ThinkingLevel`](../../providers/model-schema.md#symbol-thinkinglevel).
