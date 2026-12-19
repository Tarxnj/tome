# packages/ai/src/providers/zai.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/zai.models.ts`](../../../../../packages/ai/src/providers/zai.models.ts).

## Symbol `ZAI_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/zai.models.ts#L5).

```ts
declare const ZAI_CLASSIFIER_MODELS: {};
```

## Symbol `ZAI_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/zai.models.ts#L4).

```ts
declare const ZAI_IMAGE_MODELS: {};
```

## Symbol `ZAI_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/zai.models.ts#L3).

```ts
declare const ZAI_MODELS: {
	"glm-4.7": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-4.7";
		provider: "zai";
	};
	"glm-5-turbo": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5-turbo";
		provider: "zai";
	};
	"glm-5.2": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.2";
		provider: "zai";
	};
	"glm-5.2-highspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.2-highspeed";
		provider: "zai";
	};
	"glm-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3";
		provider: "zai";
	};
	"glm-5.3-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3-flash";
		provider: "zai";
	};
	"glm-5.3-highspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3-highspeed";
		provider: "zai";
	};
	"glm-5.4": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.4";
		provider: "zai";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
