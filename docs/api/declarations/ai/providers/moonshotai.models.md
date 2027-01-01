# packages/ai/src/providers/moonshotai.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/moonshotai.models.ts`](../../../../../packages/ai/src/providers/moonshotai.models.ts).

## Symbol `MOONSHOTAI_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/moonshotai.models.ts#L5).

```ts
declare const MOONSHOTAI_CLASSIFIER_MODELS: {};
```

## Symbol `MOONSHOTAI_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/moonshotai.models.ts#L4).

```ts
declare const MOONSHOTAI_IMAGE_MODELS: {};
```

## Symbol `MOONSHOTAI_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/moonshotai.models.ts#L3).

```ts
declare const MOONSHOTAI_MODELS: {
	"kimi-k2.6": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k2.6";
		provider: "moonshotai";
	};
	"kimi-k2.7-code": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k2.7-code";
		provider: "moonshotai";
	};
	"kimi-k2.7-code-highspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k2.7-code-highspeed";
		provider: "moonshotai";
	};
	"kimi-k3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3";
		provider: "moonshotai";
	};
	"kimi-k3.1-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3.1-pro";
		provider: "moonshotai";
	};
	"kimi-k3.1-pro-highspeed": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3.1-pro-highspeed";
		provider: "moonshotai";
	};
	"kimi-k3.2-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3.2-flash";
		provider: "moonshotai";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
