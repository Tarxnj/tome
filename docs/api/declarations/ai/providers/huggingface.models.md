# packages/ai/src/providers/huggingface.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/huggingface.models.ts`](../../../../../packages/ai/src/providers/huggingface.models.ts).

## Symbol `HUGGINGFACE_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/huggingface.models.ts#L5).

```ts
declare const HUGGINGFACE_CLASSIFIER_MODELS: {};
```

## Symbol `HUGGINGFACE_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/huggingface.models.ts#L4).

```ts
declare const HUGGINGFACE_IMAGE_MODELS: {};
```

## Symbol `HUGGINGFACE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/huggingface.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const HUGGINGFACE_MODELS: {
	"Amazon-FMR/Ergo": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Amazon-FMR/Ergo";
		provider: "huggingface";
	};
	"CohereLabs/command-a-plus-05-2026-bf16": import("../model-types.ts").Model<"openai-completions"> & {
		id: "CohereLabs/command-a-plus-05-2026-bf16";
		provider: "huggingface";
	};
	"LiquidAI/LFM2.5-24B-A2B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "LiquidAI/LFM2.5-24B-A2B";
		provider: "huggingface";
	};
	"LiquidAI/LFM3-1.7B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "LiquidAI/LFM3-1.7B";
		provider: "huggingface";
	};
	"MiniMaxAI/MiniMax-M2.5": import("../model-types.ts").Model<"openai-completions"> & {
		id: "MiniMaxAI/MiniMax-M2.5";
		provider: "huggingface";
	};
	"MiniMaxAI/MiniMax-M2.7": import("../model-types.ts").Model<"openai-completions"> & {
		id: "MiniMaxAI/MiniMax-M2.7";
		provider: "huggingface";
	};
	"MiniMaxAI/MiniMax-M3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "MiniMaxAI/MiniMax-M3";
		provider: "huggingface";
	};
	"MiniMaxAI/MiniMax-M3.1-Flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "MiniMaxAI/MiniMax-M3.1-Flash";
		provider: "huggingface";
	};
	"Qwen/Qwen2.5-72B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen2.5-72B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3-14B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-14B";
		provider: "huggingface";
	};
	"Qwen/Qwen3-235B-A22B-Instruct-2507": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-235B-A22B-Instruct-2507";
		provider: "huggingface";
	};
	"Qwen/Qwen3-30B-A3B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-30B-A3B";
		provider: "huggingface";
	};
	"Qwen/Qwen3-30B-A3B-Instruct-2507": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-30B-A3B-Instruct-2507";
		provider: "huggingface";
	};
	"Qwen/Qwen3-32B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-32B";
		provider: "huggingface";
	};
	"Qwen/Qwen3-Coder-30B-A3B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-Coder-30B-A3B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3-Coder-480B-A35B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-Coder-480B-A35B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3-Coder-Next": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-Coder-Next";
		provider: "huggingface";
	};
	"Qwen/Qwen3-Next-80B-A3B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-Next-80B-A3B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3-VL-235B-A22B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-VL-235B-A22B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3-VL-30B-A3B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-VL-30B-A3B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3-VL-8B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3-VL-8B-Instruct";
		provider: "huggingface";
	};
	"Qwen/Qwen3.5-27B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.5-27B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.5-35B-A3B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.5-35B-A3B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.5-397B-A17B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.5-397B-A17B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.5-9B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.5-9B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.6-27B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.6-27B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.6-35B-A3B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.6-35B-A3B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.8-2.4T-A95B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.8-2.4T-A95B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.8-27B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.8-27B";
		provider: "huggingface";
	};
	"Qwen/Qwen3.8-Flash-Next": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen3.8-Flash-Next";
		provider: "huggingface";
	};
	"Qwen/Qwen4-35B-A3B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "Qwen/Qwen4-35B-A3B";
		provider: "huggingface";
	};
	"RadixArk/DaisyRose-27B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "RadixArk/DaisyRose-27B";
		provider: "huggingface";
	};
	"RekaAI/reka-edge-2603": import("../model-types.ts").Model<"openai-completions"> & {
		id: "RekaAI/reka-edge-2603";
		provider: "huggingface";
	};
	"XiaomiMiMo/MiMo-V2.6-Flash-MOPD": import("../model-types.ts").Model<"openai-completions"> & {
		id: "XiaomiMiMo/MiMo-V2.6-Flash-MOPD";
		provider: "huggingface";
	};
	"XiaomiMiMo/MiMo-V2.6-Flash-RL": import("../model-types.ts").Model<"openai-completions"> & {
		id: "XiaomiMiMo/MiMo-V2.6-Flash-RL";
		provider: "huggingface";
	};
	"XiaomiMiMo/MiMo-V2.6-Pro-RL": import("../model-types.ts").Model<"openai-completions"> & {
		id: "XiaomiMiMo/MiMo-V2.6-Pro-RL";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V3";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V3.1": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V3.1";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V3.2": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V3.2";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4-Flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4-Flash";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4-Flash-0731": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4-Flash-0731";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4-Flash-Vision-Exp": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4-Flash-Vision-Exp";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4-Pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4-Pro";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4-Pro-0813": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4-Pro-0813";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4.1-Flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4.1-Flash";
		provider: "huggingface";
	};
	"deepseek-ai/DeepSeek-V4.1-Flash-1017": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-ai/DeepSeek-V4.1-Flash-1017";
		provider: "huggingface";
	};
	"google/gemma-3-12b-it": import("../model-types.ts").Model<"openai-completions"> & {
		id: "google/gemma-3-12b-it";
		provider: "huggingface";
	};
	"google/gemma-3-27b-it": import("../model-types.ts").Model<"openai-completions"> & {
		id: "google/gemma-3-27b-it";
		provider: "huggingface";
	};
	"google/gemma-4-26B-A4B-it": import("../model-types.ts").Model<"openai-completions"> & {
		id: "google/gemma-4-26B-A4B-it";
		provider: "huggingface";
	};
	"google/gemma-4-31B-it": import("../model-types.ts").Model<"openai-completions"> & {
		id: "google/gemma-4-31B-it";
		provider: "huggingface";
	};
	"ibm-granite/granite-4.2-8b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "ibm-granite/granite-4.2-8b";
		provider: "huggingface";
	};
	"inclusionAI/Ling-3.0-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "inclusionAI/Ling-3.0-flash";
		provider: "huggingface";
	};
	"inclusionAI/Ling-3.0-flash-VL": import("../model-types.ts").Model<"openai-completions"> & {
		id: "inclusionAI/Ling-3.0-flash-VL";
		provider: "huggingface";
	};
	"inclusionAI/LingSante-3.1-air-VL": import("../model-types.ts").Model<"openai-completions"> & {
		id: "inclusionAI/LingSante-3.1-air-VL";
		provider: "huggingface";
	};
	"meta-llama/Llama-3.1-70B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-llama/Llama-3.1-70B-Instruct";
		provider: "huggingface";
	};
	"meta-llama/Llama-3.1-8B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-llama/Llama-3.1-8B-Instruct";
		provider: "huggingface";
	};
	"meta-llama/Llama-3.3-70B-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-llama/Llama-3.3-70B-Instruct";
		provider: "huggingface";
	};
	"meta-llama/Llama-4-Maverick-17B-128E-Instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-llama/Llama-4-Maverick-17B-128E-Instruct";
		provider: "huggingface";
	};
	"meta-models/Muse-Glimmer-30B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-models/Muse-Glimmer-30B";
		provider: "huggingface";
	};
	"meta-models/Muse-Spark-Open-816B-A42B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "meta-models/Muse-Spark-Open-816B-A42B";
		provider: "huggingface";
	};
	"mistralai/Mistral-Large-4-1T-A52B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mistralai/Mistral-Large-4-1T-A52B";
		provider: "huggingface";
	};
	"moonshotai/Kimi-K2.5": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K2.5";
		provider: "huggingface";
	};
	"moonshotai/Kimi-K2.6": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K2.6";
		provider: "huggingface";
	};
	"moonshotai/Kimi-K2.7-Code": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K2.7-Code";
		provider: "huggingface";
	};
	"moonshotai/Kimi-K3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K3";
		provider: "huggingface";
	};
	"moonshotai/Kimi-K3.1-Pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "moonshotai/Kimi-K3.1-Pro";
		provider: "huggingface";
	};
	"nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16";
		provider: "huggingface";
	};
	"nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8";
		provider: "huggingface";
	};
	"nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16";
		provider: "huggingface";
	};
	"nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16";
		provider: "huggingface";
	};
	"nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16";
		provider: "huggingface";
	};
	"openai/gpt-oss-120b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-120b";
		provider: "huggingface";
	};
	"openai/gpt-oss-20b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-20b";
		provider: "huggingface";
	};
	"openai/gpt-oss-safeguard-20b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-safeguard-20b";
		provider: "huggingface";
	};
	"reflection/Beam-1.0-501B-A23B": import("../model-types.ts").Model<"openai-completions"> & {
		id: "reflection/Beam-1.0-501B-A23B";
		provider: "huggingface";
	};
	"tencent/Hy4": import("../model-types.ts").Model<"openai-completions"> & {
		id: "tencent/Hy4";
		provider: "huggingface";
	};
	"tencent/Hy4-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "tencent/Hy4-flash";
		provider: "huggingface";
	};
	"thinkingmachines/Inkling": import("../model-types.ts").Model<"openai-completions"> & {
		id: "thinkingmachines/Inkling";
		provider: "huggingface";
	};
	"thinkingmachines/Inkling-2-Mini": import("../model-types.ts").Model<"openai-completions"> & {
		id: "thinkingmachines/Inkling-2-Mini";
		provider: "huggingface";
	};
	"thinkingmachines/Inkling-2-Small": import("../model-types.ts").Model<"openai-completions"> & {
		id: "thinkingmachines/Inkling-2-Small";
		provider: "huggingface";
	};
	"thinkingmachines/Inkling-Small": import("../model-types.ts").Model<"openai-completions"> & {
		id: "thinkingmachines/Inkling-Small";
		provider: "huggingface";
	};
	"zai-org/GLM-4.6": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-4.6";
		provider: "huggingface";
	};
	"zai-org/GLM-4.7": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-4.7";
		provider: "huggingface";
	};
	"zai-org/GLM-4.7-Flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-4.7-Flash";
		provider: "huggingface";
	};
	"zai-org/GLM-5": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5";
		provider: "huggingface";
	};
	"zai-org/GLM-5.2": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.2";
		provider: "huggingface";
	};
	"zai-org/GLM-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.3";
		provider: "huggingface";
	};
	"zai-org/GLM-5.3-Flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "zai-org/GLM-5.3-Flash";
		provider: "huggingface";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
