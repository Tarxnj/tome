# packages/ai/src/providers/groq.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/groq.models.ts`](../../../../../packages/ai/src/providers/groq.models.ts).

## Symbol `GROQ_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/groq.models.ts#L5).

```ts
declare const GROQ_CLASSIFIER_MODELS: {};
```

## Symbol `GROQ_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/groq.models.ts#L4).

```ts
declare const GROQ_IMAGE_MODELS: {};
```

## Symbol `GROQ_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/groq.models.ts#L3).

```ts
declare const GROQ_MODELS: {
	"openai/gpt-oss-120b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-120b";
		provider: "groq";
	};
	"openai/gpt-oss-20b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-20b";
		provider: "groq";
	};
	"openai/gpt-oss-safeguard-20b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "openai/gpt-oss-safeguard-20b";
		provider: "groq";
	};
	"qwen/qwen3.8-27b": import("../model-types.ts").Model<"openai-completions"> & {
		id: "qwen/qwen3.8-27b";
		provider: "groq";
	};
};
```

Referenced declarations: [`Model`](../model-types.md#symbol-model).
