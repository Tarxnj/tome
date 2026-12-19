# packages/ai/src/utils/text.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/text.ts`](../../../../../packages/ai/src/utils/text.ts).

## Symbol `contentText`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/text.ts#L6).

```ts
export declare function contentText(content: string | readonly (TextContent | ImageContent | ThinkingContent | ToolCall)[], separator?: string): string;
```

Referenced declarations: [`ImageContent`](../model-types.md#symbol-imagecontent), [`TextContent`](../model-types.md#symbol-textcontent), [`ThinkingContent`](../model-types.md#symbol-thinkingcontent), [`ToolCall`](../message-types.md#symbol-toolcall).

## Symbol `getSystemMessageText`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/text.ts#L14).

```ts
export declare function getSystemMessageText(message: SystemMessage): string;
```

Referenced declarations: [`SystemMessage`](../message-types.md#symbol-systemmessage).

## Symbol `ownedSlice`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/text.ts#L2).

```ts
export declare function ownedSlice(text: string, start: number, end?: number): string;
```

## Symbol `renderSystemMessageUpdate`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/text.ts#L19).

```ts
export declare function renderSystemMessageUpdate(message: SystemMessage): string;
```

Referenced declarations: [`SystemMessage`](../message-types.md#symbol-systemmessage).
