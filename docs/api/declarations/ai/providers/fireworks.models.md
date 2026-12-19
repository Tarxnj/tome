# packages/ai/src/providers/fireworks.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/fireworks.models.ts`](../../../../../packages/ai/src/providers/fireworks.models.ts).

## Symbol `FIREWORKS_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/fireworks.models.ts#L5).

```ts
declare const FIREWORKS_CLASSIFIER_MODELS: {};
```

## Symbol `FIREWORKS_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/fireworks.models.ts#L4).

```ts
declare const FIREWORKS_IMAGE_MODELS: {};
```

## Symbol `FIREWORKS_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/fireworks.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const FIREWORKS_MODELS: {
	"accounts/fireworks/models/deepseek-v4p1-flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/deepseek-v4p1-flash";
		provider: "fireworks";
	};
	"accounts/fireworks/models/deepseek-v4p1-flash-1017": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/deepseek-v4p1-flash-1017";
		provider: "fireworks";
	};
	"accounts/fireworks/models/ember-1": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/ember-1";
		provider: "fireworks";
	};
	"accounts/fireworks/models/glm-5p3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/models/glm-5p3";
		provider: "fireworks";
	};
	"accounts/fireworks/models/glm-5p3-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/models/glm-5p3-flash";
		provider: "fireworks";
	};
	"accounts/fireworks/models/hy4-flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/hy4-flash";
		provider: "fireworks";
	};
	"accounts/fireworks/models/inkling-2-mini": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/inkling-2-mini";
		provider: "fireworks";
	};
	"accounts/fireworks/models/inkling-2-small": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/inkling-2-small";
		provider: "fireworks";
	};
	"accounts/fireworks/models/kimi-k3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/models/kimi-k3";
		provider: "fireworks";
	};
	"accounts/fireworks/models/kimi-k3p1-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/models/kimi-k3p1-pro";
		provider: "fireworks";
	};
	"accounts/fireworks/models/minimax-m3": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/minimax-m3";
		provider: "fireworks";
	};
	"accounts/fireworks/models/minimax-m3p1-flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/minimax-m3p1-flash";
		provider: "fireworks";
	};
	"accounts/fireworks/models/muse-spark-open": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/muse-spark-open";
		provider: "fireworks";
	};
	"accounts/fireworks/models/nemotron-3-ultra-nvfp4": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/nemotron-3-ultra-nvfp4";
		provider: "fireworks";
	};
	"accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b";
		provider: "fireworks";
	};
	"accounts/fireworks/models/qwen3p8-2p4t-a95b": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/qwen3p8-2p4t-a95b";
		provider: "fireworks";
	};
	"accounts/fireworks/models/qwen3p8-max": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/qwen3p8-max";
		provider: "fireworks";
	};
	"accounts/fireworks/models/qwen4-max": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/qwen4-max";
		provider: "fireworks";
	};
	"accounts/fireworks/models/ultramarine-1-flash-us": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/models/ultramarine-1-flash-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-flash-latest": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-flash-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-1017-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-1017-us": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-1017-us-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-us-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-us": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/deepseek-v4p1-flash-us-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/deepseek-v4p1-flash-us-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/ember-1-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/ember-1-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-fast";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flash-flex": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flash-flex";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flash-flex-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flash-flex-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flash-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flash-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flash-us": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flash-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flash-us-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flash-us-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flex": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flex";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-flex-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-flex-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-us": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-5p3-us-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-5p3-us-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-fast-latest": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-fast-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-flash-latest": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-flash-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/glm-latest": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/glm-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/hy4-flash-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/hy4-flash-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/inkling-2-mini-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/inkling-2-mini-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-fast-latest": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/kimi-fast-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3-fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3-fast";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3-us": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3-us-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3-us-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3p1-pro-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3p1-pro-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3p1-pro-ultrafast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3p1-pro-ultrafast";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3p1-pro-us": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3p1-pro-us";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-k3p1-pro-us-spot": import("../model-types.ts").Model<"openai-completions"> & {
		id: "accounts/fireworks/routers/kimi-k3p1-pro-us-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/kimi-latest": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/kimi-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/minimax-latest": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/minimax-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/muse-spark-open-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/muse-spark-open-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/nemotron-3-ultra-nvfp4-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/nemotron-3-ultra-nvfp4-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/qwen-max-latest": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/qwen-max-latest";
		provider: "fireworks";
	};
	"accounts/fireworks/routers/qwen4-max-spot": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "accounts/fireworks/routers/qwen4-max-spot";
		provider: "fireworks";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
