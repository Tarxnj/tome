# packages/ai/src/api/shared/text-blocks.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/text-blocks.ts`](../../../../../../packages/ai/src/api/shared/text-blocks.ts).

## Symbol `Kind`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/text-blocks.ts#L5).

```ts
type Kind = "text" | "thinking";
```

## Symbol `textBlocks`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/text-blocks.ts#L8).

```ts
export declare function textBlocks(output: AssistantMessage, events: AssistantMessageEventStream): {
	append: (type: Kind, text: string, incoming?: string) => void;
	endBlock: () => void;
};
```

Referenced declarations: [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`AssistantMessageEventStream`](../../utils/event-stream.md#symbol-assistantmessageeventstream), [`Kind`](text-blocks.md#symbol-kind).
