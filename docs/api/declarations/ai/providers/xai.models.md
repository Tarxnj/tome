# packages/ai/src/providers/xai.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/xai.models.ts`](../../../../../packages/ai/src/providers/xai.models.ts).

## Symbol `XAI_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/xai.models.ts#L5).

```ts
declare const XAI_CLASSIFIER_MODELS: {};
```

## Symbol `XAI_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/xai.models.ts#L4).

```ts
declare const XAI_IMAGE_MODELS: {};
```

## Symbol `XAI_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/xai.models.ts#L3).

```ts
declare const XAI_MODELS: {
	"grok-4.3": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.3";
		provider: "xai";
	};
	"grok-4.5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.5";
		provider: "xai";
	};
	"grok-4.6": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.6";
		provider: "xai";
	};
	"grok-4.7": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.7";
		provider: "xai";
	};
	"grok-5-beta": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-5-beta";
		provider: "xai";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
