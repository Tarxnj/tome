# packages/ai/src/providers/cloudflare-ai-gateway.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/cloudflare-ai-gateway.models.ts`](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.models.ts).

## Symbol `CLOUDFLARE_AI_GATEWAY_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.models.ts#L5).

```ts
declare const CLOUDFLARE_AI_GATEWAY_CLASSIFIER_MODELS: {};
```

## Symbol `CLOUDFLARE_AI_GATEWAY_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.models.ts#L4).

```ts
declare const CLOUDFLARE_AI_GATEWAY_IMAGE_MODELS: {};
```

## Symbol `CLOUDFLARE_AI_GATEWAY_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const CLOUDFLARE_AI_GATEWAY_MODELS: {
	"claude-fable-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-fable-5-1": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5-1";
		provider: "cloudflare-ai-gateway";
	};
	"claude-fable-5-2": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5-2";
		provider: "cloudflare-ai-gateway";
	};
	"claude-haiku-4-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-4-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-haiku-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-5-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-opus-4-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-opus-4-6": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-6";
		provider: "cloudflare-ai-gateway";
	};
	"claude-opus-4-7": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-7";
		provider: "cloudflare-ai-gateway";
	};
	"claude-opus-4-8": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-8";
		provider: "cloudflare-ai-gateway";
	};
	"claude-opus-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-opus-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-5-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-sonnet-4-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-4-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-sonnet-4-6": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-4-6";
		provider: "cloudflare-ai-gateway";
	};
	"claude-sonnet-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-5";
		provider: "cloudflare-ai-gateway";
	};
	"claude-sonnet-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-5-5";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-4.1": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4.1";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-4.1-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4.1-mini";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-4.1-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4.1-nano";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-4o": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4o";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-4o-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4o-mini";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-mini";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-nano";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.1": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.1";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.4": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.4-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-mini";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.4-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-nano";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.4-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-pro";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.5";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.5-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.5-pro";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-luna";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-sol";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-5.6-terra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-terra";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-astra";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-luna";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-sol";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6.1-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-sol";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6.1-terra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-terra";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6.2-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-astra";
		provider: "cloudflare-ai-gateway";
	};
	"gpt-6.2-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-sol";
		provider: "cloudflare-ai-gateway";
	};
	o3: import("../model-types.ts").Model<"openai-responses"> & {
		id: "o3";
		provider: "cloudflare-ai-gateway";
	};
	"o3-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "o3-mini";
		provider: "cloudflare-ai-gateway";
	};
	"o4-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "o4-mini";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/daily-co/phonellm-mini-alpha-2": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/daily-co/phonellm-mini-alpha-2";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/google/gemma-4-26b-a4b-it": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/google/gemma-4-26b-a4b-it";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/ibm-granite/granite-4.0-h-micro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/ibm-granite/granite-4.0-h-micro";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/meta/llama-4-scout-17b-16e-instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/meta/llama-4-scout-17b-16e-instruct";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/mistralai/mistral-small-3.1-24b-instruct": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/mistralai/mistral-small-3.1-24b-instruct";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/openai/gpt-oss-120b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/openai/gpt-oss-120b";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/openai/gpt-oss-20b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/openai/gpt-oss-20b";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/qwen/qwen3.8-27b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/qwen/qwen3.8-27b";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/thinkingmachines/inkling-2-small": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/thinkingmachines/inkling-2-small";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/zai-org/glm-4.7-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/zai-org/glm-4.7-flash";
		provider: "cloudflare-ai-gateway";
	};
	"workers-ai/@cf/zai-org/glm-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "workers-ai/@cf/zai-org/glm-5.3";
		provider: "cloudflare-ai-gateway";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
