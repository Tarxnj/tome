# packages/ai/src/providers/openrouter.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/openrouter.ts`](../../../../../packages/ai/src/providers/openrouter.ts).

## Symbol `openrouterProvider`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/openrouter.ts#L110).

```ts
export declare function openrouterProvider(): Provider<"anthropic-messages" | "openai-completions">;
```

Referenced declarations: [`Provider`](../model-registry.md#symbol-provider).

## Symbol `personalizeOpenRouterCatalog`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/openrouter.ts#L56).

```ts
export declare function personalizeOpenRouterCatalog(catalog: readonly AnyModel[], context: Pick<RefreshModelsContext, "signal" | "allowNetwork"> & Partial<RefreshModelsContext>): Promise<readonly AnyModel[]>;
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`RefreshModelsContext`](../model-registry.md#symbol-refreshmodelscontext).
