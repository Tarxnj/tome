# packages/ai/src/providers/deepseek.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/deepseek.models.ts`](../../../../../packages/ai/src/providers/deepseek.models.ts).

## Symbol `DEEPSEEK_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/deepseek.models.ts#L5).

```ts
declare const DEEPSEEK_CLASSIFIER_MODELS: {};
```

## Symbol `DEEPSEEK_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/deepseek.models.ts#L4).

```ts
declare const DEEPSEEK_IMAGE_MODELS: {};
```

## Symbol `DEEPSEEK_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/deepseek.models.ts#L3).

```ts
declare const DEEPSEEK_MODELS: {
	"deepseek-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-flash";
		provider: "deepseek";
	};
	"deepseek-v4-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4-pro";
		provider: "deepseek";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
