# packages/ai/src/providers/minimax.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/minimax.models.ts`](../../../../../packages/ai/src/providers/minimax.models.ts).

## Symbol `MINIMAX_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/minimax.models.ts#L5).

```ts
declare const MINIMAX_CLASSIFIER_MODELS: {};
```

## Symbol `MINIMAX_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/minimax.models.ts#L4).

```ts
declare const MINIMAX_IMAGE_MODELS: {};
```

## Symbol `MINIMAX_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/minimax.models.ts#L3).

```ts
declare const MINIMAX_MODELS: {
	"MiniMax-M2.7": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M2.7";
		provider: "minimax";
	};
	"MiniMax-M2.7-highspeed": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M2.7-highspeed";
		provider: "minimax";
	};
	"MiniMax-M3": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M3";
		provider: "minimax";
	};
	"MiniMax-M3.1-Flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M3.1-Flash";
		provider: "minimax";
	};
	"MiniMax-M4": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M4";
		provider: "minimax";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
