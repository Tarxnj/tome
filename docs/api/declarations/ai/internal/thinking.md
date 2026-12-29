# packages/ai/src/internal/thinking.ts

[API index](../../../README.md)

Source: [`packages/ai/src/internal/thinking.ts`](../../../../../packages/ai/src/internal/thinking.ts).

## Symbol `clampThinkingLevel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/internal/thinking.ts#L12).

```ts
export declare function clampThinkingLevel<A extends Api>(model: Model<A>, level: ModelThinkingLevel): ModelThinkingLevel;
```

Referenced declarations: [`Api`](../model-types.md#symbol-api), [`Model`](../model-types.md#symbol-model), [`ModelThinkingLevel`](../providers/model-schema.md#symbol-modelthinkinglevel).

## Symbol `getSupportedThinkingLevels`

Kind: function.

[Source declaration](../../../../../packages/ai/src/internal/thinking.ts#L4).

```ts
export declare function getSupportedThinkingLevels<A extends Api>(model: Model<A>): ModelThinkingLevel[];
```

Referenced declarations: [`Api`](../model-types.md#symbol-api), [`Model`](../model-types.md#symbol-model), [`ModelThinkingLevel`](../providers/model-schema.md#symbol-modelthinkinglevel).
