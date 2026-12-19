# packages/ai/src/providers/baseten.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/baseten.models.ts`](../../../../../packages/ai/src/providers/baseten.models.ts).

## Symbol `BASETEN_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/baseten.models.ts#L5).

```ts
declare const BASETEN_CLASSIFIER_MODELS: {
	"decision-models/baseten-bison-latest": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "decision-models/baseten-bison-latest";
		provider: "baseten";
	};
	"decision-models/baseten-elephant-9b-latest": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "decision-models/baseten-elephant-9b-latest";
		provider: "baseten";
	};
	"decision-models/baseten-groundhog-latest": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "decision-models/baseten-groundhog-latest";
		provider: "baseten";
	};
	"decision-models/baseten-joey-2b-latest": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "decision-models/baseten-joey-2b-latest";
		provider: "baseten";
	};
	"decision-models/baseten-mammoth-27b-latest": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "decision-models/baseten-mammoth-27b-latest";
		provider: "baseten";
	};
};
```

Referenced declarations: [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `BASETEN_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/baseten.models.ts#L4).

```ts
declare const BASETEN_IMAGE_MODELS: {};
```

## Symbol `BASETEN_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/baseten.models.ts#L3).

```ts
declare const BASETEN_MODELS: {
	"deepseek-ai/DeepSeek-V4-Pro-0813": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4-Pro-0813";
		provider: "baseten";
	};
	"deepseek-ai/DeepSeek-V4.1-Flash-1017": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4.1-Flash-1017";
		provider: "baseten";
	};
	"deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast";
		provider: "baseten";
	};
	"meta-models/muse-spark-open": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-models/muse-spark-open";
		provider: "baseten";
	};
	"moonshotai/Kimi-K3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K3";
		provider: "baseten";
	};
	"moonshotai/Kimi-K3.1-Pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K3.1-Pro";
		provider: "baseten";
	};
	"nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B";
		provider: "baseten";
	};
	"openai/gpt-oss-120b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-120b";
		provider: "baseten";
	};
	"reflection/Beam-1.0": import("../model-types.ts").Model<"openai-completions"> & {
		id: "reflection/Beam-1.0";
		provider: "baseten";
	};
	"zai-org/GLM-5.2": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.2";
		provider: "baseten";
	};
	"zai-org/GLM-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.3";
		provider: "baseten";
	};
	"zai-org/GLM-5.3-Fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.3-Fast";
		provider: "baseten";
	};
	"zai-org/GLM-5.3-Flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.3-Flash";
		provider: "baseten";
	};
	"zai-org/GLM-5.4": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.4";
		provider: "baseten";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
