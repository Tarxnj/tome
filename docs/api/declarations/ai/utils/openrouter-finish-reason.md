# packages/ai/src/utils/openrouter-finish-reason.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/openrouter-finish-reason.ts`](../../../../../packages/ai/src/utils/openrouter-finish-reason.ts).

## Symbol `applyOpenRouterNativeFinishReason`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/openrouter-finish-reason.ts#L9).

```ts
export declare function applyOpenRouterNativeFinishReason(message: AssistantMessage, finishReason: string, nativeReason: string): void;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage).

## Symbol `flagOpenRouterEmptyStop`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/openrouter-finish-reason.ts#L21).

```ts
export declare function flagOpenRouterEmptyStop(message: AssistantMessage, nativeReason: string): void;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage).

## Symbol `readOpenRouterNativeFinishReason`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/openrouter-finish-reason.ts#L3).

```ts
export declare function readOpenRouterNativeFinishReason(choice: object): string | undefined;
```
