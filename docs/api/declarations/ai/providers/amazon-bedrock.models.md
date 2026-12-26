# packages/ai/src/providers/amazon-bedrock.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/amazon-bedrock.models.ts`](../../../../../packages/ai/src/providers/amazon-bedrock.models.ts).

## Symbol `AMAZON_BEDROCK_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/amazon-bedrock.models.ts#L5).

```ts
declare const AMAZON_BEDROCK_CLASSIFIER_MODELS: {};
```

## Symbol `AMAZON_BEDROCK_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/amazon-bedrock.models.ts#L4).

```ts
declare const AMAZON_BEDROCK_IMAGE_MODELS: {};
```

## Symbol `AMAZON_BEDROCK_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/amazon-bedrock.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const AMAZON_BEDROCK_MODELS: {
	"amazon.nova-2-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "amazon.nova-2-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"amazon.nova-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "amazon.nova-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"amazon.nova-micro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "amazon.nova-micro-v1:0";
		provider: "amazon-bedrock";
	};
	"amazon.nova-pro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "amazon.nova-pro-v1:0";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-fable-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-fable-5";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-fable-5-1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-fable-5-1";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-fable-5-2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-fable-5-2";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-opus-4-1-20250805-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-opus-4-1-20250805-v1:0";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-opus-4-5-20251101-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-opus-4-5-20251101-v1:0";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-opus-4-6-v1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-opus-4-6-v1";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-opus-4-7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-opus-4-7";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-opus-4-8": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-opus-4-8";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-opus-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-opus-5-5";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-sonnet-4-5-20250929-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-sonnet-4-5-20250929-v1:0";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-sonnet-4-6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-sonnet-4-6";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-sonnet-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-sonnet-5";
		provider: "amazon-bedrock";
	};
	"anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"apac.amazon.nova-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "apac.amazon.nova-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"apac.amazon.nova-micro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "apac.amazon.nova-micro-v1:0";
		provider: "amazon-bedrock";
	};
	"apac.amazon.nova-pro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "apac.amazon.nova-pro-v1:0";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-opus-4-6-v1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-opus-4-6-v1";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-opus-4-7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-opus-4-7";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-opus-4-8": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-opus-4-8";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-opus-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-opus-5";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-opus-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-opus-5-5";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-sonnet-4-5-20250929-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-sonnet-4-5-20250929-v1:0";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-sonnet-4-6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-sonnet-4-6";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-sonnet-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-sonnet-5";
		provider: "amazon-bedrock";
	};
	"au.anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "au.anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"ca.amazon.nova-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "ca.amazon.nova-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"ca.anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "ca.anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"ca.anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "ca.anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"deepseek.v3-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "deepseek.v3-v1:0";
		provider: "amazon-bedrock";
	};
	"deepseek.v3.2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "deepseek.v3.2";
		provider: "amazon-bedrock";
	};
	"eu.amazon.nova-2-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.amazon.nova-2-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.amazon.nova-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.amazon.nova-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.amazon.nova-micro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.amazon.nova-micro-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.amazon.nova-pro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.amazon.nova-pro-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-opus-4-5-20251101-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-opus-4-5-20251101-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-opus-4-6-v1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-opus-4-6-v1";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-opus-4-7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-opus-4-7";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-opus-4-8": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-opus-4-8";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-opus-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-opus-5";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-opus-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-opus-5-5";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-sonnet-4-5-20250929-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-sonnet-4-5-20250929-v1:0";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-sonnet-4-6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-sonnet-4-6";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-sonnet-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-sonnet-5";
		provider: "amazon-bedrock";
	};
	"eu.anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"eu.mistral.pixtral-large-2502-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "eu.mistral.pixtral-large-2502-v1:0";
		provider: "amazon-bedrock";
	};
	"global.amazon.ergo-1.0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.amazon.ergo-1.0";
		provider: "amazon-bedrock";
	};
	"global.amazon.nova-2-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.amazon.nova-2-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-fable-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-fable-5";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-fable-5-1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-fable-5-1";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-fable-5-2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-fable-5-2";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-opus-4-5-20251101-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-opus-4-5-20251101-v1:0";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-opus-4-6-v1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-opus-4-6-v1";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-opus-4-7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-opus-4-7";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-opus-4-8": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-opus-4-8";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-opus-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-opus-5";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-opus-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-opus-5-5";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-sonnet-4-5-20250929-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-sonnet-4-5-20250929-v1:0";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-sonnet-4-6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-sonnet-4-6";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-sonnet-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-sonnet-5";
		provider: "amazon-bedrock";
	};
	"global.anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"global.moonshotai.kimi-k3": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.moonshotai.kimi-k3";
		provider: "amazon-bedrock";
	};
	"global.moonshotai.kimi-k3.1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.moonshotai.kimi-k3.1";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-5.6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-5.6-luna";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-5.6-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-5.6-sol";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-5.6-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-5.6-terra";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6-astra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6-astra";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6-luna";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6-sol";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6.1-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6.1-sol";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6.1-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6.1-terra";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6.2-astra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6.2-astra";
		provider: "amazon-bedrock";
	};
	"global.openai.gpt-6.2-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.openai.gpt-6.2-sol";
		provider: "amazon-bedrock";
	};
	"global.xai.grok-4.6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.xai.grok-4.6";
		provider: "amazon-bedrock";
	};
	"global.xai.grok-4.7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.xai.grok-4.7";
		provider: "amazon-bedrock";
	};
	"global.zai.glm-5.3": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.zai.glm-5.3";
		provider: "amazon-bedrock";
	};
	"global.zai.glm-5.4": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "global.zai.glm-5.4";
		provider: "amazon-bedrock";
	};
	"google.gemma-4-26b-a4b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "google.gemma-4-26b-a4b";
		provider: "amazon-bedrock";
	};
	"google.gemma-4-31b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "google.gemma-4-31b";
		provider: "amazon-bedrock";
	};
	"google.gemma-4-e2b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "google.gemma-4-e2b";
		provider: "amazon-bedrock";
	};
	"in.anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"in.anthropic.claude-opus-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.anthropic.claude-opus-5";
		provider: "amazon-bedrock";
	};
	"in.anthropic.claude-sonnet-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.anthropic.claude-sonnet-5";
		provider: "amazon-bedrock";
	};
	"in.moonshotai.kimi-k3": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.moonshotai.kimi-k3";
		provider: "amazon-bedrock";
	};
	"in.moonshotai.kimi-k3.1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.moonshotai.kimi-k3.1";
		provider: "amazon-bedrock";
	};
	"in.openai.gpt-5.6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.openai.gpt-5.6-luna";
		provider: "amazon-bedrock";
	};
	"in.openai.gpt-5.6-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "in.openai.gpt-5.6-terra";
		provider: "amazon-bedrock";
	};
	"jp.amazon.nova-2-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.amazon.nova-2-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-opus-4-7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-opus-4-7";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-opus-4-8": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-opus-4-8";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-opus-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-opus-5-5";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-sonnet-4-5-20250929-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-sonnet-4-5-20250929-v1:0";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-sonnet-4-6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-sonnet-4-6";
		provider: "amazon-bedrock";
	};
	"jp.anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "jp.anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"meta.llama3-1-70b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "meta.llama3-1-70b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"meta.llama3-1-8b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "meta.llama3-1-8b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"meta.llama3-3-70b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "meta.llama3-3-70b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"meta.llama4-maverick-17b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "meta.llama4-maverick-17b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"meta.llama4-scout-17b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "meta.llama4-scout-17b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"minimax.minimax-m2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "minimax.minimax-m2";
		provider: "amazon-bedrock";
	};
	"minimax.minimax-m2.1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "minimax.minimax-m2.1";
		provider: "amazon-bedrock";
	};
	"minimax.minimax-m2.5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "minimax.minimax-m2.5";
		provider: "amazon-bedrock";
	};
	"mistral.devstral-2-123b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.devstral-2-123b";
		provider: "amazon-bedrock";
	};
	"mistral.magistral-small-2509": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.magistral-small-2509";
		provider: "amazon-bedrock";
	};
	"mistral.ministral-3-14b-instruct": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.ministral-3-14b-instruct";
		provider: "amazon-bedrock";
	};
	"mistral.ministral-3-3b-instruct": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.ministral-3-3b-instruct";
		provider: "amazon-bedrock";
	};
	"mistral.ministral-3-8b-instruct": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.ministral-3-8b-instruct";
		provider: "amazon-bedrock";
	};
	"mistral.mistral-large-3-675b-instruct": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.mistral-large-3-675b-instruct";
		provider: "amazon-bedrock";
	};
	"mistral.pixtral-large-2502-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.pixtral-large-2502-v1:0";
		provider: "amazon-bedrock";
	};
	"mistral.voxtral-mini-3b-2507": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.voxtral-mini-3b-2507";
		provider: "amazon-bedrock";
	};
	"mistral.voxtral-small-24b-2507": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "mistral.voxtral-small-24b-2507";
		provider: "amazon-bedrock";
	};
	"moonshot.kimi-k2-thinking": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "moonshot.kimi-k2-thinking";
		provider: "amazon-bedrock";
	};
	"moonshotai.kimi-k2.5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "moonshotai.kimi-k2.5";
		provider: "amazon-bedrock";
	};
	"nvidia.nemotron-nano-12b-v2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "nvidia.nemotron-nano-12b-v2";
		provider: "amazon-bedrock";
	};
	"nvidia.nemotron-nano-3-30b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "nvidia.nemotron-nano-3-30b";
		provider: "amazon-bedrock";
	};
	"nvidia.nemotron-nano-9b-v2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "nvidia.nemotron-nano-9b-v2";
		provider: "amazon-bedrock";
	};
	"nvidia.nemotron-super-3-120b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "nvidia.nemotron-super-3-120b";
		provider: "amazon-bedrock";
	};
	"openai.gpt-5.4": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-5.4";
		provider: "amazon-bedrock";
	};
	"openai.gpt-5.5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-5.5";
		provider: "amazon-bedrock";
	};
	"openai.gpt-5.6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-5.6-luna";
		provider: "amazon-bedrock";
	};
	"openai.gpt-5.6-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-5.6-sol";
		provider: "amazon-bedrock";
	};
	"openai.gpt-5.6-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-5.6-terra";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6-astra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6-astra";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6-luna";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6-sol";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6.1-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6.1-sol";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6.1-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6.1-terra";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6.2-astra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6.2-astra";
		provider: "amazon-bedrock";
	};
	"openai.gpt-6.2-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-6.2-sol";
		provider: "amazon-bedrock";
	};
	"openai.gpt-oss-120b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-oss-120b";
		provider: "amazon-bedrock";
	};
	"openai.gpt-oss-120b-1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-oss-120b-1:0";
		provider: "amazon-bedrock";
	};
	"openai.gpt-oss-20b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-oss-20b";
		provider: "amazon-bedrock";
	};
	"openai.gpt-oss-20b-1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-oss-20b-1:0";
		provider: "amazon-bedrock";
	};
	"openai.gpt-oss-safeguard-120b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-oss-safeguard-120b";
		provider: "amazon-bedrock";
	};
	"openai.gpt-oss-safeguard-20b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "openai.gpt-oss-safeguard-20b";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-235b-a22b-2507-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-235b-a22b-2507-v1:0";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-32b-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-32b-v1:0";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-coder-30b-a3b-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-coder-30b-a3b-v1:0";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-coder-480b-a35b-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-coder-480b-a35b-v1:0";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-coder-next": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-coder-next";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-next-80b-a3b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-next-80b-a3b";
		provider: "amazon-bedrock";
	};
	"qwen.qwen3-vl-235b-a22b": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "qwen.qwen3-vl-235b-a22b";
		provider: "amazon-bedrock";
	};
	"us-gov.openai.gpt-oss-120b-1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us-gov.openai.gpt-oss-120b-1:0";
		provider: "amazon-bedrock";
	};
	"us-gov.openai.gpt-oss-20b-1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us-gov.openai.gpt-oss-20b-1:0";
		provider: "amazon-bedrock";
	};
	"us.amazon.ergo-1.0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.amazon.ergo-1.0";
		provider: "amazon-bedrock";
	};
	"us.amazon.nova-2-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.amazon.nova-2-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"us.amazon.nova-lite-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.amazon.nova-lite-v1:0";
		provider: "amazon-bedrock";
	};
	"us.amazon.nova-micro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.amazon.nova-micro-v1:0";
		provider: "amazon-bedrock";
	};
	"us.amazon.nova-pro-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.amazon.nova-pro-v1:0";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-fable-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-fable-5";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-fable-5-1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-fable-5-1";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-fable-5-2": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-fable-5-2";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-haiku-4-5-20251001-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-haiku-4-5-20251001-v1:0";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-haiku-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-haiku-5-5";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-4-1-20250805-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-4-1-20250805-v1:0";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-4-5-20251101-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-4-5-20251101-v1:0";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-4-6-v1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-4-6-v1";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-4-7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-4-7";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-4-8": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-4-8";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-5";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-opus-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-opus-5-5";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-sonnet-4-5-20250929-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-sonnet-4-6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-sonnet-4-6";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-sonnet-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-sonnet-5";
		provider: "amazon-bedrock";
	};
	"us.anthropic.claude-sonnet-5-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.anthropic.claude-sonnet-5-5";
		provider: "amazon-bedrock";
	};
	"us.meta.llama3-1-70b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.meta.llama3-1-70b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"us.meta.llama3-1-8b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.meta.llama3-1-8b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"us.meta.llama3-3-70b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.meta.llama3-3-70b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"us.meta.llama4-maverick-17b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.meta.llama4-maverick-17b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"us.meta.llama4-scout-17b-instruct-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.meta.llama4-scout-17b-instruct-v1:0";
		provider: "amazon-bedrock";
	};
	"us.mistral.pixtral-large-2502-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.mistral.pixtral-large-2502-v1:0";
		provider: "amazon-bedrock";
	};
	"us.moonshotai.kimi-k3": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.moonshotai.kimi-k3";
		provider: "amazon-bedrock";
	};
	"us.moonshotai.kimi-k3.1": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.moonshotai.kimi-k3.1";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-5.4": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-5.4";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-5.5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-5.5";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-5.6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-5.6-luna";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-5.6-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-5.6-sol";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-5.6-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-5.6-terra";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6-astra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6-astra";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6-luna": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6-luna";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6-sol";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6.1-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6.1-sol";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6.1-terra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6.1-terra";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6.2-astra": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6.2-astra";
		provider: "amazon-bedrock";
	};
	"us.openai.gpt-6.2-sol": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.openai.gpt-6.2-sol";
		provider: "amazon-bedrock";
	};
	"us.writer.palmyra-x4-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.writer.palmyra-x4-v1:0";
		provider: "amazon-bedrock";
	};
	"us.writer.palmyra-x5-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.writer.palmyra-x5-v1:0";
		provider: "amazon-bedrock";
	};
	"us.xai.grok-4.6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.xai.grok-4.6";
		provider: "amazon-bedrock";
	};
	"us.xai.grok-4.7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.xai.grok-4.7";
		provider: "amazon-bedrock";
	};
	"us.zai.glm-5.3": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.zai.glm-5.3";
		provider: "amazon-bedrock";
	};
	"us.zai.glm-5.4": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "us.zai.glm-5.4";
		provider: "amazon-bedrock";
	};
	"writer.palmyra-x4-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "writer.palmyra-x4-v1:0";
		provider: "amazon-bedrock";
	};
	"writer.palmyra-x5-v1:0": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "writer.palmyra-x5-v1:0";
		provider: "amazon-bedrock";
	};
	"xai.grok-4.3": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "xai.grok-4.3";
		provider: "amazon-bedrock";
	};
	"xai.grok-4.6": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "xai.grok-4.6";
		provider: "amazon-bedrock";
	};
	"zai.glm-4.7": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "zai.glm-4.7";
		provider: "amazon-bedrock";
	};
	"zai.glm-4.7-flash": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "zai.glm-4.7-flash";
		provider: "amazon-bedrock";
	};
	"zai.glm-5": import("../model-types.ts").Model<"bedrock-converse-stream"> & {
		id: "zai.glm-5";
		provider: "amazon-bedrock";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
