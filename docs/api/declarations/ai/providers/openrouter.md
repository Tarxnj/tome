# packages/ai/src/providers/openrouter.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/openrouter.ts`](../../../../../packages/ai/src/providers/openrouter.ts).

## Symbol `openrouterProvider`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/openrouter.ts#L99).

```ts
export declare function openrouterProvider(): Provider<"anthropic-messages" | "openai-completions">;
```

Referenced declarations: [`Provider`](../model-registry.md#symbol-provider).

## Symbol `personalizeOpenRouterCatalog`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/openrouter.ts#L54).

```ts
export declare function personalizeOpenRouterCatalog(catalog: readonly AnyModel[], context: RefreshModelsContext): Promise<readonly AnyModel[]>;
```

Referenced declarations: [`AnyModel`](../model-types.md#symbol-anymodel), [`RefreshModelsContext`](../model-registry.md#symbol-refreshmodelscontext).
