# packages/ai/src/providers/openai.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/openai.models.ts`](../../../../../packages/ai/src/providers/openai.models.ts).

## Symbol `OPENAI_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/openai.models.ts#L5).

```ts
declare const OPENAI_CLASSIFIER_MODELS: {
	"gpt-6-luna": import("../model-types.ts").ClassifierModel<"openai-decisions"> & {
		id: "gpt-6-luna";
		provider: "openai";
	};
};
```

Referenced declarations: [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `OPENAI_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/openai.models.ts#L4).

```ts
declare const OPENAI_IMAGE_MODELS: {};
```

## Symbol `OPENAI_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/openai.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const OPENAI_MODELS: {
	"chat-latest": import("../model-types.ts").Model<"openai-responses"> & {
		id: "chat-latest";
		provider: "openai";
	};
	"gpt-4.1": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4.1";
		provider: "openai";
	};
	"gpt-4.1-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4.1-mini";
		provider: "openai";
	};
	"gpt-4o": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4o";
		provider: "openai";
	};
	"gpt-4o-2024-08-06": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4o-2024-08-06";
		provider: "openai";
	};
	"gpt-4o-2024-11-20": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4o-2024-11-20";
		provider: "openai";
	};
	"gpt-4o-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-4o-mini";
		provider: "openai";
	};
	"gpt-5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5";
		provider: "openai";
	};
	"gpt-5-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-mini";
		provider: "openai";
	};
	"gpt-5-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-nano";
		provider: "openai";
	};
	"gpt-5-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-pro";
		provider: "openai";
	};
	"gpt-5.1": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.1";
		provider: "openai";
	};
	"gpt-5.2": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.2";
		provider: "openai";
	};
	"gpt-5.2-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.2-pro";
		provider: "openai";
	};
	"gpt-5.3-codex": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.3-codex";
		provider: "openai";
	};
	"gpt-5.4": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4";
		provider: "openai";
	};
	"gpt-5.4-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-mini";
		provider: "openai";
	};
	"gpt-5.4-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-nano";
		provider: "openai";
	};
	"gpt-5.4-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-pro";
		provider: "openai";
	};
	"gpt-5.5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.5";
		provider: "openai";
	};
	"gpt-5.5-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.5-pro";
		provider: "openai";
	};
	"gpt-5.6-cyber": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-cyber";
		provider: "openai";
	};
	"gpt-5.6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-luna";
		provider: "openai";
	};
	"gpt-5.6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-sol";
		provider: "openai";
	};
	"gpt-5.6-terra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-terra";
		provider: "openai";
	};
	"gpt-6-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-astra";
		provider: "openai";
	};
	"gpt-6-astra-healthcare": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-astra-healthcare";
		provider: "openai";
	};
	"gpt-6-cyber": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-cyber";
		provider: "openai";
	};
	"gpt-6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-luna";
		provider: "openai";
	};
	"gpt-6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-sol";
		provider: "openai";
	};
	"gpt-6.1-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-sol";
		provider: "openai";
	};
	"gpt-6.1-sol-healthcare": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-sol-healthcare";
		provider: "openai";
	};
	"gpt-6.1-terra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-terra";
		provider: "openai";
	};
	"gpt-6.2-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-astra";
		provider: "openai";
	};
	"gpt-6.2-astra-healthcare": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-astra-healthcare";
		provider: "openai";
	};
	"gpt-6.2-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-sol";
		provider: "openai";
	};
	"gpt-6.2-sol-healthcare": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-sol-healthcare";
		provider: "openai";
	};
	"gpt-6.3-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.3-astra";
		provider: "openai";
	};
	"gpt-daybreak-blue-latest": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-daybreak-blue-latest";
		provider: "openai";
	};
	"gpt-daybreak-red-latest": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-daybreak-red-latest";
		provider: "openai";
	};
	o3: import("../model-types.ts").Model<"openai-responses"> & {
		id: "o3";
		provider: "openai";
	};
	"o3-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "o3-pro";
		provider: "openai";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
