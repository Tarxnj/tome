# packages/ai/src/utils/token-estimates.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/token-estimates.ts`](../../../../../packages/ai/src/utils/token-estimates.ts).

## Symbol `ContextUsageEstimate`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/token-estimates.ts#L4).

```ts
export interface ContextUsageEstimate {
	tokens: number;
	usageTokens: number;
	trailingTokens: number;
	lastUsageIndex: number | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `tokens` | [Source](../../../../../packages/ai/src/utils/token-estimates.ts#L5) |
| `usageTokens` | [Source](../../../../../packages/ai/src/utils/token-estimates.ts#L6) |
| `trailingTokens` | [Source](../../../../../packages/ai/src/utils/token-estimates.ts#L7) |
| `lastUsageIndex` | [Source](../../../../../packages/ai/src/utils/token-estimates.ts#L8) |

## Symbol `calculateContextTokens`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/token-estimates.ts#L17).

```ts
export declare function calculateContextTokens(usage: Usage): number;
```

Referenced declarations: [`Usage`](../message-types.md#symbol-usage).

## Symbol `estimateContextTokens`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/token-estimates.ts#L50).

```ts
export declare function estimateContextTokens(context: TranscriptContext | readonly Message[]): ContextUsageEstimate;
```

Referenced declarations: [`ContextUsageEstimate`](token-estimates.md#symbol-contextusageestimate), [`Message`](../message-types.md#symbol-message), [`TranscriptContext`](../message-types.md#symbol-transcriptcontext).

## Symbol `estimateMessageTokens`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/token-estimates.ts#L32).

```ts
export declare function estimateMessageTokens(message: Message): number;
```

Referenced declarations: [`Message`](../message-types.md#symbol-message).

## Symbol `estimateTextAndImageContentTokens`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/token-estimates.ts#L23).

```ts
export declare function estimateTextAndImageContentTokens(content: string | (TextContent | ImageContent)[]): number;
```

Referenced declarations: [`ImageContent`](../model-types.md#symbol-imagecontent), [`TextContent`](../model-types.md#symbol-textcontent).

## Symbol `estimateTextTokens`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/token-estimates.ts#L20).

```ts
export declare function estimateTextTokens(text: string): number;
```
