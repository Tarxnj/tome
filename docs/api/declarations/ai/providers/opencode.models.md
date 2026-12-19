# packages/ai/src/providers/opencode.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/opencode.models.ts`](../../../../../packages/ai/src/providers/opencode.models.ts).

## Symbol `OPENCODE_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/opencode.models.ts#L5).

```ts
declare const OPENCODE_CLASSIFIER_MODELS: {
	"gemini-decision-1": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "gemini-decision-1";
		provider: "opencode";
	};
	"gpt-6-luna-decision": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "gpt-6-luna-decision";
		provider: "opencode";
	};
	"jev-1.13": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "jev-1.13";
		provider: "opencode";
	};
	"jev-1.13-free": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "jev-1.13-free";
		provider: "opencode";
	};
	"jev-1.14": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "jev-1.14";
		provider: "opencode";
	};
};
```

Referenced declarations: [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `OPENCODE_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/opencode.models.ts#L4).

```ts
declare const OPENCODE_IMAGE_MODELS: {};
```

## Symbol `OPENCODE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/opencode.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const OPENCODE_MODELS: {
	"amazon-ergo-1.0": import("../model-types.ts").Model<"openai-completions"> & {
		id: "amazon-ergo-1.0";
		provider: "opencode";
	};
	"big-pickle": import("../model-types.ts").Model<"openai-completions"> & {
		id: "big-pickle";
		provider: "opencode";
	};
	"claude-fable-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5";
		provider: "opencode";
	};
	"claude-fable-5-1": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5-1";
		provider: "opencode";
	};
	"claude-fable-5-2": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5-2";
		provider: "opencode";
	};
	"claude-haiku-4-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-4-5";
		provider: "opencode";
	};
	"claude-haiku-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-5-5";
		provider: "opencode";
	};
	"claude-opus-4-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-5";
		provider: "opencode";
	};
	"claude-opus-4-6": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-6";
		provider: "opencode";
	};
	"claude-opus-4-7": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-7";
		provider: "opencode";
	};
	"claude-opus-4-8": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4-8";
		provider: "opencode";
	};
	"claude-opus-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-5";
		provider: "opencode";
	};
	"claude-opus-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-5-5";
		provider: "opencode";
	};
	"claude-sonnet-4-6": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-4-6";
		provider: "opencode";
	};
	"claude-sonnet-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-5";
		provider: "opencode";
	};
	"claude-sonnet-5-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-5-5";
		provider: "opencode";
	};
	"deepseek-v4-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4-pro";
		provider: "opencode";
	};
	"deepseek-v4.1-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4.1-flash";
		provider: "opencode";
	};
	"deepseek-v4.1-flash-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4.1-flash-free";
		provider: "opencode";
	};
	"deepseek-v4.1-flash-ultra-fast": import("../model-types.ts").Model<"openai-completions"> & {
		id: "deepseek-v4.1-flash-ultra-fast";
		provider: "opencode";
	};
	"flint-v1.1-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "flint-v1.1-free";
		provider: "opencode";
	};
	"gemini-3.5-flash": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-3.5-flash";
		provider: "opencode";
	};
	"gemini-3.5-flash-lite": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-3.5-flash-lite";
		provider: "opencode";
	};
	"gemini-3.6-flash": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-3.6-flash";
		provider: "opencode";
	};
	"gemini-3.7-flash": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-3.7-flash";
		provider: "opencode";
	};
	"gemini-3.8-flash": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-3.8-flash";
		provider: "opencode";
	};
	"gemini-4-argon": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-4-argon";
		provider: "opencode";
	};
	"gemini-4-carbon": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-4-carbon";
		provider: "opencode";
	};
	"gemini-4-hydrogen": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-4-hydrogen";
		provider: "opencode";
	};
	"gemini-4-neon": import("../model-types.ts").Model<"google-generative-ai"> & {
		id: "gemini-4-neon";
		provider: "opencode";
	};
	"glm-5.3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3";
		provider: "opencode";
	};
	"glm-5.3-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "glm-5.3-flash";
		provider: "opencode";
	};
	"gpt-5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5";
		provider: "opencode";
	};
	"gpt-5-codex": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-codex";
		provider: "opencode";
	};
	"gpt-5-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5-nano";
		provider: "opencode";
	};
	"gpt-5.1": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.1";
		provider: "opencode";
	};
	"gpt-5.1-codex": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.1-codex";
		provider: "opencode";
	};
	"gpt-5.1-codex-max": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.1-codex-max";
		provider: "opencode";
	};
	"gpt-5.1-codex-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.1-codex-mini";
		provider: "opencode";
	};
	"gpt-5.2": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.2";
		provider: "opencode";
	};
	"gpt-5.2-codex": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.2-codex";
		provider: "opencode";
	};
	"gpt-5.3-codex": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.3-codex";
		provider: "opencode";
	};
	"gpt-5.4": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4";
		provider: "opencode";
	};
	"gpt-5.4-mini": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-mini";
		provider: "opencode";
	};
	"gpt-5.4-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-nano";
		provider: "opencode";
	};
	"gpt-5.4-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-pro";
		provider: "opencode";
	};
	"gpt-5.5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.5";
		provider: "opencode";
	};
	"gpt-5.5-pro": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.5-pro";
		provider: "opencode";
	};
	"gpt-5.6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-luna";
		provider: "opencode";
	};
	"gpt-5.6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-sol";
		provider: "opencode";
	};
	"gpt-5.6-terra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-terra";
		provider: "opencode";
	};
	"gpt-6-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-astra";
		provider: "opencode";
	};
	"gpt-6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-luna";
		provider: "opencode";
	};
	"gpt-6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-sol";
		provider: "opencode";
	};
	"gpt-6.1-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-sol";
		provider: "opencode";
	};
	"gpt-6.2-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-astra";
		provider: "opencode";
	};
	"gpt-6.2-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-sol";
		provider: "opencode";
	};
	"grok-4.5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.5";
		provider: "opencode";
	};
	"grok-4.6": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.6";
		provider: "opencode";
	};
	"grok-4.7": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.7";
		provider: "opencode";
	};
	"grok-build-0.1": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-build-0.1";
		provider: "opencode";
	};
	"hy4-flash-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "hy4-flash-free";
		provider: "opencode";
	};
	"iceman-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "iceman-free";
		provider: "opencode";
	};
	"kimi-k3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3";
		provider: "opencode";
	};
	"kimi-k3.1-pro": import("../model-types.ts").Model<"openai-completions"> & {
		id: "kimi-k3.1-pro";
		provider: "opencode";
	};
	"mimo-v2.6-flash-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mimo-v2.6-flash-free";
		provider: "opencode";
	};
	"minimax-m2.5": import("../model-types.ts").Model<"openai-completions"> & {
		id: "minimax-m2.5";
		provider: "opencode";
	};
	"minimax-m2.7": import("../model-types.ts").Model<"openai-completions"> & {
		id: "minimax-m2.7";
		provider: "opencode";
	};
	"minimax-m3": import("../model-types.ts").Model<"openai-completions"> & {
		id: "minimax-m3";
		provider: "opencode";
	};
	"mistral-large-4": import("../model-types.ts").Model<"openai-completions"> & {
		id: "mistral-large-4";
		provider: "opencode";
	};
	"muse-ember-1.0": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-ember-1.0";
		provider: "opencode";
	};
	"muse-ember-1.1-free": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-ember-1.1-free";
		provider: "opencode";
	};
	"muse-spark-1.2": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-spark-1.2";
		provider: "opencode";
	};
	"muse-spark-1.3": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-spark-1.3";
		provider: "opencode";
	};
	"muse-wonder-1.0": import("../model-types.ts").Model<"openai-responses"> & {
		id: "muse-wonder-1.0";
		provider: "opencode";
	};
	"nemotron-3.5-lightning-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nemotron-3.5-lightning-free";
		provider: "opencode";
	};
	"nemotron-3.5-super-vl-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "nemotron-3.5-super-vl-free";
		provider: "opencode";
	};
	"qwen3.5-plus": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen3.5-plus";
		provider: "opencode";
	};
	"qwen3.6-plus": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen3.6-plus";
		provider: "opencode";
	};
	"qwen3.8-flash": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "qwen3.8-flash";
		provider: "opencode";
	};
	"qwen3.8-max": import("../model-types.ts").Model<"openai-completions"> & {
		id: "qwen3.8-max";
		provider: "opencode";
	};
	"qwen3.8-omni-flash": import("../model-types.ts").Model<"openai-completions"> & {
		id: "qwen3.8-omni-flash";
		provider: "opencode";
	};
	"seaglass-alpha-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "seaglass-alpha-free";
		provider: "opencode";
	};
	"subq-savant-1.4-free": import("../model-types.ts").Model<"openai-responses"> & {
		id: "subq-savant-1.4-free";
		provider: "opencode";
	};
	"tidepool-alpha-free": import("../model-types.ts").Model<"openai-completions"> & {
		id: "tidepool-alpha-free";
		provider: "opencode";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
