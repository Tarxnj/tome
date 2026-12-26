# packages/ai/src/api/openai/chat-completions-messages.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/openai/chat-completions-messages.ts`](../../../../../../packages/ai/src/api/openai/chat-completions-messages.ts).

## Symbol `ConvertCompletionsMessagesOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/openai/chat-completions-messages.ts#L22).

```ts
export interface ConvertCompletionsMessagesOptions {
	grammarToolInputProperties?: ReadonlyMap<string, string>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `grammarToolInputProperties` | [Source](../../../../../../packages/ai/src/api/openai/chat-completions-messages.ts#L23) |

## Symbol `convertMessages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/openai/chat-completions-messages.ts#L152).

```ts
export declare function convertMessages(model: Model<"openai-completions">, context: TranscriptContext, compat: CompletionsCompat, options?: ConvertCompletionsMessagesOptions): ChatCompletionMessageParam[];
```

Referenced declarations: [`CompletionsCompat`](chat-completions-compat.md#symbol-completionscompat), [`ConvertCompletionsMessagesOptions`](chat-completions-messages.md#symbol-convertcompletionsmessagesoptions), [`Model`](../../model-types.md#symbol-model), [`TranscriptContext`](../../message-types.md#symbol-transcriptcontext).
