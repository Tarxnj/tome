# packages/ai/src/api/shared/transform-messages.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/transform-messages.ts`](../../../../../../packages/ai/src/api/shared/transform-messages.ts).

## Symbol `SplitErrorToolResult`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L27).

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
| `content` | [Source](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L28) |
| `caption` | [Source](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L29) |
| `images` | [Source](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L30) |

Referenced declarations: [`ImageContent`](../../model-types.md#symbol-imagecontent), [`TextContent`](../../model-types.md#symbol-textcontent).

## Symbol `groupToolResults`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L12).

```ts
export declare function groupToolResults(messages: readonly Message[]): Generator<AssistantMessage | import("../../message-types.ts").SystemMessage | import("../../message-types.ts").UserMessage | {
	role: "toolResults";
	results: {
		role: "toolResult";
		toolCallId: string;
		toolName: string;
		content: (TextContent | ImageContent)[];
		details?: import("../../json-types.ts").JsonValue;
		usage?: import("../../message-types.ts").Usage;
		nestedCalls?: import("../../message-types.ts").NestedToolCalls;
		isError: boolean;
		timestamp: number;
		durationMs?: number;
	}[];
}, void, unknown>;
```

Referenced declarations: [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`ImageContent`](../../model-types.md#symbol-imagecontent), [`JsonValue`](../../json-types.md#symbol-jsonvalue), [`Message`](../../message-types.md#symbol-message), [`NestedToolCalls`](../../message-types.md#symbol-nestedtoolcalls), [`SystemMessage`](../../message-types.md#symbol-systemmessage), [`TextContent`](../../model-types.md#symbol-textcontent), [`Usage`](../../message-types.md#symbol-usage), [`UserMessage`](../../message-types.md#symbol-usermessage).

## Symbol `splitErrorToolResultImages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L46).

```ts
export declare function splitErrorToolResultImages(message: ToolResultMessage): SplitErrorToolResult | undefined;
```

Referenced declarations: [`SplitErrorToolResult`](transform-messages.md#symbol-spliterrortoolresult), [`ToolResultMessage`](../../message-types.md#symbol-toolresultmessage).

## Symbol `transformMessages`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L75).

```ts
export declare function transformMessages<A extends Api>(messages: Message[], model: Model<A>, normalizeToolCallId?: (id: string, model: Model<A>, source: AssistantMessage) => string): Message[];
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AssistantMessage`](../../message-types.md#symbol-assistantmessage), [`Message`](../../message-types.md#symbol-message), [`Model`](../../model-types.md#symbol-model).

## Symbol `wireCallId`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/transform-messages.ts#L58).

```ts
export declare function wireCallId(id: string): string;
```
