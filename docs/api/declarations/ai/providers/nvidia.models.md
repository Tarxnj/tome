# packages/ai/src/providers/nvidia.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/nvidia.models.ts`](../../../../../packages/ai/src/providers/nvidia.models.ts).

## Symbol `NVIDIA_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/nvidia.models.ts#L5).

```ts
declare const NVIDIA_CLASSIFIER_MODELS: {};
```

## Symbol `NVIDIA_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/nvidia.models.ts#L4).

```ts
declare const NVIDIA_IMAGE_MODELS: {};
```

## Symbol `NVIDIA_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/nvidia.models.ts#L3).

```ts
declare const NVIDIA_MODELS: {
	"minimaxai/minimax-m3.1-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "minimaxai/minimax-m3.1-flash";
		provider: "nvidia";
	};
	"mistralai/mistral-large-4-1t-a52b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mistralai/mistral-large-4-1t-a52b";
		provider: "nvidia";
	};
	"moonshotai/kimi-k3.1-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/kimi-k3.1-pro";
		provider: "nvidia";
	};
	"nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
		provider: "nvidia";
	};
	"nvidia/nemotron-3-ultra-550b-a55b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/nemotron-3-ultra-550b-a55b";
		provider: "nvidia";
	};
	"nvidia/nemotron-3.5-bolt-e4b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/nemotron-3.5-bolt-e4b";
		provider: "nvidia";
	};
	"nvidia/nemotron-3.5-lightning-30b-a3b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/nemotron-3.5-lightning-30b-a3b";
		provider: "nvidia";
	};
	"nvidia/nemotron-3.5-super-vl-120b-a12b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/nemotron-3.5-super-vl-120b-a12b";
		provider: "nvidia";
	};
	"poolside/laguna-xs-2.1": import("../model-types.ts").Model<"openai-completions"> & {
		id: "poolside/laguna-xs-2.1";
		provider: "nvidia";
	};
	"stepfun-ai/step-5-preview": import("../model-types.ts").Model<"openai-completions"> & {
		id: "stepfun-ai/step-5-preview";
		provider: "nvidia";
	};
	"thinkingmachines/inkling-2-mini": import("../model-types.ts").Model<"openai-completions"> & {
		id: "thinkingmachines/inkling-2-mini";
		provider: "nvidia";
	};
	"thinkingmachines/inkling-2-small": import("../model-types.ts").Model<"openai-completions"> & {
		id: "thinkingmachines/inkling-2-small";
		provider: "nvidia";
	};
	"z-ai/glm-5.3-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "z-ai/glm-5.3-flash";
		provider: "nvidia";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
