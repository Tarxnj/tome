# packages/ai/src/providers/opencode-go.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/opencode-go.models.ts`](../../../../../packages/ai/src/providers/opencode-go.models.ts).

## Symbol `OPENCODE_GO_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/opencode-go.models.ts#L5).

```ts
declare const OPENCODE_GO_CLASSIFIER_MODELS: {
	"gemini-decision-1": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "gemini-decision-1";
		provider: "opencode-go";
	};
	"gpt-6-luna-decision": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "gpt-6-luna-decision";
		provider: "opencode-go";
	};
	"jev-1.14": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "jev-1.14";
		provider: "opencode-go";
	};
};
```

Referenced declarations: [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `OPENCODE_GO_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/opencode-go.models.ts#L4).

```ts
declare const OPENCODE_GO_IMAGE_MODELS: {};
```

## Symbol `OPENCODE_GO_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/opencode-go.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const OPENCODE_GO_MODELS: {
	"beam-contributor": import("../model-types.ts").Model<"openai-completions"> & {
		id: "beam-contributor";
		provider: "opencode-go";
	};
	"claude-haiku-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-5-5";
		provider: "opencode-go";
	};
	"deepseek-v4-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4-pro";
		provider: "opencode-go";
	};
	"deepseek-v4.1-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4.1-flash";
		provider: "opencode-go";
	};
	"gemini-4-argon": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-4-argon";
		provider: "opencode-go";
	};
	"glm-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3";
		provider: "opencode-go";
	};
	"glm-5.3-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3-flash";
		provider: "opencode-go";
	};
	"glm-5.4": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.4";
		provider: "opencode-go";
	};
	"gpt-5.6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-luna";
		provider: "opencode-go";
	};
	"gpt-6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-luna";
		provider: "opencode-go";
	};
	"grok-4.7": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.7";
		provider: "opencode-go";
	};
	hy4: import("../model-types.ts").Model<"openai-completions"> & {
		id: "hy4";
		provider: "opencode-go";
	};
	"hy4-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "hy4-flash";
		provider: "opencode-go";
	};
	"iceman-contributor-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "iceman-contributor-free";
		provider: "opencode-go";
	};
	"kimi-k3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3";
		provider: "opencode-go";
	};
	"kimi-k3.1-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3.1-pro";
		provider: "opencode-go";
	};
	"longcat-2.5": import("../model-types.ts").Model<"openai-completions"> & {
		id: "longcat-2.5";
		provider: "opencode-go";
	};
	"mimo-v2.6-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mimo-v2.6-flash";
		provider: "opencode-go";
	};
	"mimo-v2.6-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mimo-v2.6-pro";
		provider: "opencode-go";
	};
	"minimax-m3": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "minimax-m3";
		provider: "opencode-go";
	};
	"minimax-m3.1-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "minimax-m3.1-flash";
		provider: "opencode-go";
	};
	"minimax-m4": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "minimax-m4";
		provider: "opencode-go";
	};
	"muse-ember-1.1-free": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-ember-1.1-free";
		provider: "opencode-go";
	};
	"muse-spark-1.2-contributor": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-spark-1.2-contributor";
		provider: "opencode-go";
	};
	"muse-spark-1.3-contributor": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-spark-1.3-contributor";
		provider: "opencode-go";
	};
	"qwen3.7-plus": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen3.7-plus";
		provider: "opencode-go";
	};
	"qwen3.8-flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen3.8-flash";
		provider: "opencode-go";
	};
	"qwen3.8-max": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen3.8-max";
		provider: "opencode-go";
	};
	"qwen4-max": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen4-max";
		provider: "opencode-go";
	};
	"step-5": import("../model-types.ts").Model<"openai-completions"> & {
		id: "step-5";
		provider: "opencode-go";
	};
	"subq-savant-1.4-free": import("../model-types.ts").Model<"openai-responses"> & {
		id: "subq-savant-1.4-free";
		provider: "opencode-go";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
