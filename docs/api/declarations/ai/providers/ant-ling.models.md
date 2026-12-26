# packages/ai/src/providers/ant-ling.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/ant-ling.models.ts`](../../../../../packages/ai/src/providers/ant-ling.models.ts).

## Symbol `ANT_LING_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/ant-ling.models.ts#L5).

```ts
declare const ANT_LING_CLASSIFIER_MODELS: {};
```

## Symbol `ANT_LING_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/ant-ling.models.ts#L4).

```ts
declare const ANT_LING_IMAGE_MODELS: {};
```

## Symbol `ANT_LING_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/ant-ling.models.ts#L3).

```ts
declare const ANT_LING_MODELS: {
	"Ling-3.0-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Ling-3.0-flash";
		provider: "ant-ling";
	};
	"Ling-3.0-flash-VL": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Ling-3.0-flash-VL";
		provider: "ant-ling";
	};
	"Ling-3.0-tiny": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Ling-3.0-tiny";
		provider: "ant-ling";
	};
	"Ling-3.1-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Ling-3.1-flash";
		provider: "ant-ling";
	};
	"Ling-3.2-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Ling-3.2-flash";
		provider: "ant-ling";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
