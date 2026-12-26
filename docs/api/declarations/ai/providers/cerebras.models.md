# packages/ai/src/providers/cerebras.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/cerebras.models.ts`](../../../../../packages/ai/src/providers/cerebras.models.ts).

## Symbol `CEREBRAS_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cerebras.models.ts#L5).

```ts
declare const CEREBRAS_CLASSIFIER_MODELS: {};
```

## Symbol `CEREBRAS_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cerebras.models.ts#L4).

```ts
declare const CEREBRAS_IMAGE_MODELS: {};
```

## Symbol `CEREBRAS_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cerebras.models.ts#L3).

```ts
declare const CEREBRAS_MODELS: {
	"gpt-oss-120b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "gpt-oss-120b";
		provider: "cerebras";
	};
	"qwen-3.8-27b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "qwen-3.8-27b";
		provider: "cerebras";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
