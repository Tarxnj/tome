# packages/ai/src/api/anthropic/messages.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/anthropic/messages.ts`](../../../../../../packages/ai/src/api/anthropic/messages.ts).

## Symbol `stream`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/anthropic/messages.ts#L83).

```ts
declare const stream: StreamFunction<"anthropic-messages", AnthropicOptions>;
```

Referenced declarations: [`AnthropicOptions`](../shared/options.md#symbol-anthropicoptions), [`StreamFunction`](../../provider-options.md#symbol-streamfunction).

## Symbol `streamSimple`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/anthropic/messages.ts#L348).

```ts
declare const streamSimple: StreamFunction<"anthropic-messages", SimpleStreamOptions & AnthropicMessagesSettings>;
```

Referenced declarations: [`AnthropicMessagesSettings`](../shared/options.md#symbol-anthropicmessagessettings), [`SimpleStreamOptions`](../../provider-options.md#symbol-simplestreamoptions), [`StreamFunction`](../../provider-options.md#symbol-streamfunction).
