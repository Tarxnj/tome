# packages/ai/src/providers/cloudflare-workers-ai.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/cloudflare-workers-ai.models.ts`](../../../../../packages/ai/src/providers/cloudflare-workers-ai.models.ts).

## Symbol `CLOUDFLARE_WORKERS_AI_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-workers-ai.models.ts#L5).

```ts
declare const CLOUDFLARE_WORKERS_AI_CLASSIFIER_MODELS: {
	"@cf/cloudflare/clef": import("../model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
		id: "@cf/cloudflare/clef";
		provider: "cloudflare-workers-ai";
	};
	"@cf/cloudflare/clef-flash": import("../model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
		id: "@cf/cloudflare/clef-flash";
		provider: "cloudflare-workers-ai";
	};
	"@cf/cloudflare/clef-omni": import("../model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
		id: "@cf/cloudflare/clef-omni";
		provider: "cloudflare-workers-ai";
	};
	"typesafe/jev": import("../model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
		id: "typesafe/jev";
		provider: "cloudflare-workers-ai";
	};
	"typesafe/jev-1.14.0": import("../model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
		id: "typesafe/jev-1.14.0";
		provider: "cloudflare-workers-ai";
	};
};
```

Referenced declarations: [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `CLOUDFLARE_WORKERS_AI_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-workers-ai.models.ts#L4).

```ts
declare const CLOUDFLARE_WORKERS_AI_IMAGE_MODELS: {};
```

## Symbol `CLOUDFLARE_WORKERS_AI_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-workers-ai.models.ts#L3).

```ts
declare const CLOUDFLARE_WORKERS_AI_MODELS: {
	"@cf/daily-co/phonellm-mini-alpha-2": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/daily-co/phonellm-mini-alpha-2";
		provider: "cloudflare-workers-ai";
	};
	"@cf/deepseek-ai/deepseek-v4.1-flash-1017": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
		provider: "cloudflare-workers-ai";
	};
	"@cf/google/gemma-4-26b-a4b-it": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/google/gemma-4-26b-a4b-it";
		provider: "cloudflare-workers-ai";
	};
	"@cf/ibm-granite/granite-4.0-h-micro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/ibm-granite/granite-4.0-h-micro";
		provider: "cloudflare-workers-ai";
	};
	"@cf/meta/llama-3.3-70b-instruct-fp8-fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
		provider: "cloudflare-workers-ai";
	};
	"@cf/meta/llama-4-scout-17b-16e-instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/meta/llama-4-scout-17b-16e-instruct";
		provider: "cloudflare-workers-ai";
	};
	"@cf/mistralai/mistral-small-3.1-24b-instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/mistralai/mistral-small-3.1-24b-instruct";
		provider: "cloudflare-workers-ai";
	};
	"@cf/openai/gpt-oss-120b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/openai/gpt-oss-120b";
		provider: "cloudflare-workers-ai";
	};
	"@cf/openai/gpt-oss-20b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/openai/gpt-oss-20b";
		provider: "cloudflare-workers-ai";
	};
	"@cf/qwen/qwen3.8-27b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/qwen/qwen3.8-27b";
		provider: "cloudflare-workers-ai";
	};
	"@cf/thinkingmachines/inkling-2-small": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/thinkingmachines/inkling-2-small";
		provider: "cloudflare-workers-ai";
	};
	"@cf/zai-org/glm-4.7-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/zai-org/glm-4.7-flash";
		provider: "cloudflare-workers-ai";
	};
	"@cf/zai-org/glm-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "@cf/zai-org/glm-5.3";
		provider: "cloudflare-workers-ai";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
