# packages/ai/src/api/openai/chat-completions-compat.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/openai/chat-completions-compat.ts`](../../../../../../packages/ai/src/api/openai/chat-completions-compat.ts).

## Symbol `CompletionsCompat`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/openai/chat-completions-compat.ts#L12).

```ts
export type CompletionsCompat = Required<Omit<OpenAICompletionsCompat, OptionalControls>> & Pick<OpenAICompletionsCompat, OptionalControls>;
```

Referenced declarations: [`OpenAICompletionsCompat`](../../providers/compat-schema.md#symbol-openaicompletionscompat), [`OptionalControls`](chat-completions-compat.md#symbol-optionalcontrols).

## Symbol `OptionalControls`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/openai/chat-completions-compat.ts#L4).

```ts
type OptionalControls = "cacheControlFormat" | "promptCacheKeyMode" | "thinkingTokenBudgetField" | "vllmPriority" | "supportsThinkingTokenBudget" | "supportsMidConvoSystemMessages" | "supportsMidConvoToolAdditions";
```
