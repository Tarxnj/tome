# packages/ai/src/utils/overflow.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/overflow.ts`](../../../../../packages/ai/src/utils/overflow.ts).

## Symbol `getOverflowPatterns`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/overflow.ts#L33).

```ts
export declare function getOverflowPatterns(): RegExp[];
```

## Symbol `isContextOverflow`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/overflow.ts#L39).

```ts
export declare function isContextOverflow(message: AssistantMessage, contextWindow?: number): boolean;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage).

## Symbol `isRecoverableLength`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/overflow.ts#L36).

```ts
export declare function isRecoverableLength(message: AssistantMessage, desiredMaxOutput: number): boolean;
```

Referenced declarations: [`AssistantMessage`](../message-types.md#symbol-assistantmessage).
