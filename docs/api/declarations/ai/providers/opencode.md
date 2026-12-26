# packages/ai/src/providers/opencode.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/opencode.ts`](../../../../../packages/ai/src/providers/opencode.ts).

## Symbol `OpenCodeApi`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/opencode.ts#L11).

```ts
type OpenCodeApi = "anthropic-messages" | "google-generative-ai" | "openai-completions" | "openai-responses";
```

## Symbol `opencodeProvider`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/opencode.ts#L12).

```ts
export declare function opencodeProvider(): Provider<OpenCodeApi>;
```

Referenced declarations: [`OpenCodeApi`](opencode.md#symbol-opencodeapi), [`Provider`](../model-registry.md#symbol-provider).
