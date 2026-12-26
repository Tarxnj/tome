# packages/ai/src/providers/github-copilot.models.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/github-copilot.models.ts`](../../../../../packages/ai/src/providers/github-copilot.models.ts).

## Symbol `GITHUB_COPILOT_CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/github-copilot.models.ts#L5).

```ts
declare const GITHUB_COPILOT_CLASSIFIER_MODELS: {
	"gpt-6-luna-decisions": import("../model-types.ts").ClassifierModel<"openai-decisions"> & {
		id: "gpt-6-luna-decisions";
		provider: "github-copilot";
	};
	"microsoft-decision-1": import("../model-types.ts").ClassifierModel<"typesafe-system-one"> & {
		id: "microsoft-decision-1";
		provider: "github-copilot";
	};
};
```

Referenced declarations: [`ClassifierModel`](../model-types.md#symbol-classifiermodel).

## Symbol `GITHUB_COPILOT_IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/github-copilot.models.ts#L4).

```ts
declare const GITHUB_COPILOT_IMAGE_MODELS: {};
```

## Symbol `GITHUB_COPILOT_MODELS`

Kind: value.

[Source declaration](../../../../../packages/ai/src/providers/github-copilot.models.ts#L3).

<details>
<summary>Declaration</summary>

```ts
declare const GITHUB_COPILOT_MODELS: {
	"claude-fable-5.1": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5.1";
		provider: "github-copilot";
	};
	"claude-fable-5.2": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-fable-5.2";
		provider: "github-copilot";
	};
	"claude-haiku-4.5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-4.5";
		provider: "github-copilot";
	};
	"claude-haiku-5.5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-haiku-5.5";
		provider: "github-copilot";
	};
	"claude-opus-4.8": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-4.8";
		provider: "github-copilot";
	};
	"claude-opus-5.5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-opus-5.5";
		provider: "github-copilot";
	};
	"claude-sonnet-4.6": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-4.6";
		provider: "github-copilot";
	};
	"claude-sonnet-5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-5";
		provider: "github-copilot";
	};
	"claude-sonnet-5.5": import("../model-types.ts").Model<"anthropic-messages"> & {
		id: "claude-sonnet-5.5";
		provider: "github-copilot";
	};
	"gemini-4-carbon": import("../model-types.ts").Model<"openai-completions"> & {
		id: "gemini-4-carbon";
		provider: "github-copilot";
	};
	"gemini-4-hydrogen": import("../model-types.ts").Model<"openai-completions"> & {
		id: "gemini-4-hydrogen";
		provider: "github-copilot";
	};
	"gemini-4-neon": import("../model-types.ts").Model<"openai-completions"> & {
		id: "gemini-4-neon";
		provider: "github-copilot";
	};
	"gpt-5.3-codex": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.3-codex";
		provider: "github-copilot";
	};
	"gpt-5.4-nano": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.4-nano";
		provider: "github-copilot";
	};
	"gpt-5.6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-luna";
		provider: "github-copilot";
	};
	"gpt-5.6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-5.6-sol";
		provider: "github-copilot";
	};
	"gpt-6-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-astra";
		provider: "github-copilot";
	};
	"gpt-6-luna": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-luna";
		provider: "github-copilot";
	};
	"gpt-6-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6-sol";
		provider: "github-copilot";
	};
	"gpt-6.1-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-sol";
		provider: "github-copilot";
	};
	"gpt-6.1-terra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.1-terra";
		provider: "github-copilot";
	};
	"gpt-6.2-astra": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-astra";
		provider: "github-copilot";
	};
	"gpt-6.2-sol": import("../model-types.ts").Model<"openai-responses"> & {
		id: "gpt-6.2-sol";
		provider: "github-copilot";
	};
	"grok-4.5": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.5";
		provider: "github-copilot";
	};
	"grok-4.7": import("../model-types.ts").Model<"openai-responses"> & {
		id: "grok-4.7";
		provider: "github-copilot";
	};
	"mai-code-1.1-flash": import("../model-types.ts").Model<"openai-responses"> & {
		id: "mai-code-1.1-flash";
		provider: "github-copilot";
	};
	"mai-code-2": import("../model-types.ts").Model<"openai-responses"> & {
		id: "mai-code-2";
		provider: "github-copilot";
	};
	"mai-code-2-flash": import("../model-types.ts").Model<"openai-responses"> & {
		id: "mai-code-2-flash";
		provider: "github-copilot";
	};
};
```

</details>

Referenced declarations: [`Model`](../model-types.md#symbol-model).
