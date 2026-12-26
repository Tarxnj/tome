# packages/ai/src/providers/kimi-coding.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/kimi-coding.models.ts`](../../../../../packages/ai/src/providers/kimi-coding.models.ts).

## Symbol `KIMI_CODING_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/kimi-coding.models.ts#L5).

```ts
declare const KIMI_CODING_CLASSIFIER_MODELS: {};
```

## Symbol `KIMI_CODING_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/kimi-coding.models.ts#L4).

```ts
declare const KIMI_CODING_IMAGE_MODELS: {};
```

## Symbol `KIMI_CODING_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/kimi-coding.models.ts#L3).

```ts
declare const KIMI_CODING_MODELS: {
	k3: import("../model-types.ts").Model<"openai-completions"> & {
		id: "k3";
		provider: "kimi-coding";
	};
	"k3-256k": import("../model-types.ts").Model<"openai-completions"> & {
		id: "k3-256k";
		provider: "kimi-coding";
	};
	"k3.1-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "k3.1-pro";
		provider: "kimi-coding";
	};
	"k3.1-pro-highspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "k3.1-pro-highspeed";
		provider: "kimi-coding";
	};
	"kimi-for-coding": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-for-coding";
		provider: "kimi-coding";
	};
	"kimi-for-coding-highspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-for-coding-highspeed";
		provider: "kimi-coding";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
