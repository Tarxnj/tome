# packages/ai/src/api/github-copilot/headers.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/github-copilot/headers.ts`](../../../../../../packages/ai/src/api/github-copilot/headers.ts).

## Symbol `buildCopilotDynamicHeaders`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/github-copilot/headers.ts#L14).

```ts
export declare function buildCopilotDynamicHeaders({ messages, hasImages, }: {
	messages: Message[];
	hasImages: boolean;
}): Record<string, string>;
```

Referenced declarations: [`Message`](../../message-types.md#symbol-message).

## Symbol `hasCopilotVisionInput`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/github-copilot/headers.ts#L6).

```ts
export declare function hasCopilotVisionInput(messages: Message[]): boolean;
```

Referenced declarations: [`Message`](../../message-types.md#symbol-message).

## Symbol `inferCopilotInitiator`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/github-copilot/headers.ts#L2).

```ts
export declare function inferCopilotInitiator(messages: Message[]): "user" | "agent";
```

Referenced declarations: [`Message`](../../message-types.md#symbol-message).
