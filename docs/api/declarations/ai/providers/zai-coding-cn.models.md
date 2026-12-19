# packages/ai/src/providers/zai-coding-cn.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/zai-coding-cn.models.ts`](../../../../../packages/ai/src/providers/zai-coding-cn.models.ts).

## Symbol `ZAI_CODING_CN_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/zai-coding-cn.models.ts#L5).

```ts
declare const ZAI_CODING_CN_CLASSIFIER_MODELS: {};
```

## Symbol `ZAI_CODING_CN_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/zai-coding-cn.models.ts#L4).

```ts
declare const ZAI_CODING_CN_IMAGE_MODELS: {};
```

## Symbol `ZAI_CODING_CN_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/zai-coding-cn.models.ts#L3).

```ts
declare const ZAI_CODING_CN_MODELS: {
	"glm-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3";
		provider: "zai-coding-cn";
	};
	"glm-5.3-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3-flash";
		provider: "zai-coding-cn";
	};
	"glm-5.4": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.4";
		provider: "zai-coding-cn";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
