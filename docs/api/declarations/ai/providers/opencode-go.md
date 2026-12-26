# packages/ai/src/providers/opencode-go.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/opencode-go.ts`](../../../../../packages/ai/src/providers/opencode-go.ts).

## Symbol `OpenCodeGoApi`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/opencode-go.ts#L11).

```ts
type OpenCodeGoApi = "anthropic-messages" | "google-generative-ai" | "openai-completions" | "openai-responses";
```

## Symbol `opencodeGoProvider`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/opencode-go.ts#L12).

```ts
export declare function opencodeGoProvider(): Provider<OpenCodeGoApi>;
```

Referenced declarations: [`OpenCodeGoApi`](opencode-go.md#symbol-opencodegoapi), [`Provider`](../model-registry.md#symbol-provider).
