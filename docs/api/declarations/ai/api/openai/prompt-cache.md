# packages/ai/src/api/openai/prompt-cache.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/openai/prompt-cache.ts`](../../../../../../packages/ai/src/api/openai/prompt-cache.ts).

## Symbol `OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/openai/prompt-cache.ts#L1).

```ts
declare const OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH = 64;
```

## Symbol `clampOpenAIPromptCacheKey`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/prompt-cache.ts#L2).

```ts
export declare function clampOpenAIPromptCacheKey(value: string | undefined): string | undefined;
```
