# packages/ai/src/providers/xiaomi.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/xiaomi.models.ts`](../../../../../packages/ai/src/providers/xiaomi.models.ts).

## Symbol `XIAOMI_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/xiaomi.models.ts#L5).

```ts
declare const XIAOMI_CLASSIFIER_MODELS: {};
```

## Symbol `XIAOMI_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/xiaomi.models.ts#L4).

```ts
declare const XIAOMI_IMAGE_MODELS: {};
```

## Symbol `XIAOMI_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/xiaomi.models.ts#L3).

```ts
declare const XIAOMI_MODELS: {
	"mimo-v2.6-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mimo-v2.6-flash";
		provider: "xiaomi";
	};
	"mimo-v2.6-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mimo-v2.6-pro";
		provider: "xiaomi";
	};
	"mimo-v2.6-pro-ultraspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mimo-v2.6-pro-ultraspeed";
		provider: "xiaomi";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
