# packages/ai/src/providers/minimax-cn.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/minimax-cn.models.ts`](../../../../../packages/ai/src/providers/minimax-cn.models.ts).

## Symbol `MINIMAX_CN_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/minimax-cn.models.ts#L5).

```ts
declare const MINIMAX_CN_CLASSIFIER_MODELS: {};
```

## Symbol `MINIMAX_CN_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/minimax-cn.models.ts#L4).

```ts
declare const MINIMAX_CN_IMAGE_MODELS: {};
```

## Symbol `MINIMAX_CN_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/minimax-cn.models.ts#L3).

```ts
declare const MINIMAX_CN_MODELS: {
	"MiniMax-M2.7": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M2.7";
		provider: "minimax-cn";
	};
	"MiniMax-M2.7-highspeed": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M2.7-highspeed";
		provider: "minimax-cn";
	};
	"MiniMax-M3": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M3";
		provider: "minimax-cn";
	};
	"MiniMax-M3.1-Flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M3.1-Flash";
		provider: "minimax-cn";
	};
	"MiniMax-M4": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "MiniMax-M4";
		provider: "minimax-cn";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
