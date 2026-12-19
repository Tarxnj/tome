# packages/ai/src/providers/azure.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/azure.models.ts`](../../../../../packages/ai/src/providers/azure.models.ts).

## Symbol `AZURE_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/azure.models.ts#L5).

```ts
declare const AZURE_CLASSIFIER_MODELS: {};
```

## Symbol `AZURE_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/azure.models.ts#L4).

```ts
declare const AZURE_IMAGE_MODELS: {};
```

## Symbol `AZURE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/azure.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const AZURE_MODELS: {
	"chat-latest": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "chat-latest";
		provider: "azure";
	};
	"deepseek-v4-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4-pro";
		provider: "azure";
	};
	"gpt-4.1": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-4.1";
		provider: "azure";
	};
	"gpt-4.1-mini": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-4.1-mini";
		provider: "azure";
	};
	"gpt-4o": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-4o";
		provider: "azure";
	};
	"gpt-4o-2024-08-06": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-4o-2024-08-06";
		provider: "azure";
	};
	"gpt-4o-2024-11-20": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-4o-2024-11-20";
		provider: "azure";
	};
	"gpt-4o-mini": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-4o-mini";
		provider: "azure";
	};
	"gpt-5": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5";
		provider: "azure";
	};
	"gpt-5-mini": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5-mini";
		provider: "azure";
	};
	"gpt-5-nano": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5-nano";
		provider: "azure";
	};
	"gpt-5-pro": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5-pro";
		provider: "azure";
	};
	"gpt-5.1": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.1";
		provider: "azure";
	};
	"gpt-5.2": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.2";
		provider: "azure";
	};
	"gpt-5.2-pro": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.2-pro";
		provider: "azure";
	};
	"gpt-5.3-codex": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.3-codex";
		provider: "azure";
	};
	"gpt-5.4": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.4";
		provider: "azure";
	};
	"gpt-5.4-mini": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.4-mini";
		provider: "azure";
	};
	"gpt-5.4-nano": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.4-nano";
		provider: "azure";
	};
	"gpt-5.4-pro": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.4-pro";
		provider: "azure";
	};
	"gpt-5.5": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.5";
		provider: "azure";
	};
	"gpt-5.5-pro": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.5-pro";
		provider: "azure";
	};
	"gpt-5.6-cyber": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.6-cyber";
		provider: "azure";
	};
	"gpt-5.6-luna": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.6-luna";
		provider: "azure";
	};
	"gpt-5.6-sol": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.6-sol";
		provider: "azure";
	};
	"gpt-5.6-terra": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-5.6-terra";
		provider: "azure";
	};
	"gpt-6-astra": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6-astra";
		provider: "azure";
	};
	"gpt-6-astra-healthcare": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6-astra-healthcare";
		provider: "azure";
	};
	"gpt-6-cyber": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6-cyber";
		provider: "azure";
	};
	"gpt-6-luna": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6-luna";
		provider: "azure";
	};
	"gpt-6-sol": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6-sol";
		provider: "azure";
	};
	"gpt-6.1-sol": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.1-sol";
		provider: "azure";
	};
	"gpt-6.1-sol-healthcare": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.1-sol-healthcare";
		provider: "azure";
	};
	"gpt-6.1-terra": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.1-terra";
		provider: "azure";
	};
	"gpt-6.2-astra": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.2-astra";
		provider: "azure";
	};
	"gpt-6.2-astra-healthcare": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.2-astra-healthcare";
		provider: "azure";
	};
	"gpt-6.2-sol": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.2-sol";
		provider: "azure";
	};
	"gpt-6.2-sol-healthcare": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.2-sol-healthcare";
		provider: "azure";
	};
	"gpt-6.3-astra": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-6.3-astra";
		provider: "azure";
	};
	"gpt-daybreak-blue-latest": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-daybreak-blue-latest";
		provider: "azure";
	};
	"gpt-daybreak-red-latest": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "gpt-daybreak-red-latest";
		provider: "azure";
	};
	o3: import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "o3";
		provider: "azure";
	};
	"o3-pro": import("../model-types.ts").Model<"azure-openai-responses"> & {
		id: "o3-pro";
		provider: "azure";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
