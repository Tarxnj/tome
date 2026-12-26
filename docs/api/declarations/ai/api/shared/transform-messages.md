# packages/ai/src/api/shared/transform-messages.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/transform-messages.ts`](../../../../../../packages/ai/src/api/shared/transform-messages.ts).

## Symbol `SplitErrorToolResult`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L11).

```ts
export interface SplitErrorToolResult {
	content: TextContent[];
	caption: string;
	images: ImageContent[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `content` | [Source](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L12) |
| `caption` | [Source](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L13) |
| `images` | [Source](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L14) |

Referenced declarations: [`ImageContent`](../../model-types.md#symbol-imagecontent), [`TextContent`](../../model-types.md#symbol-textcontent).

## Symbol `splitErrorToolResultImages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L30).

```ts
export declare function splitErrorToolResultImages(message: ToolResultMessage): SplitErrorToolResult | undefined;
```

Referenced declarations: [`SplitErrorToolResult`](transform-messages.md#symbol-spliterrortoolresult), [`ToolResultMessage`](../../message-types.md#symbol-toolresultmessage).

## Symbol `transformMessages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L59).

```ts
export declare function transformMessages<A extends Api>(messages: Message[], model: Model<A>, normalizeToolCallId?: (id: string, model: Model<A>, source: AssistantMessage) => string): Message[];
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`Message`](../../message-types.md#symbol-message), [`Model`](../../model-types.md#symbol-model).
