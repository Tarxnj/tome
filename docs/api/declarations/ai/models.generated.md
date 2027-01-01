# packages/ai/src/models.generated.ts

[API index](../../README.md)

Source: [`packages/ai/src/models.generated.ts`](../../../../packages/ai/src/models.generated.ts).

## Symbol `CLASSIFIER_MODELS`

Kind: value.

[Source declaration](../../../../packages/ai/src/models.generated.ts#L229).

<details>
<summary>Declaration</summary>

```ts
declare const CLASSIFIER_MODELS: {
	readonly "amazon-bedrock": {};
	readonly "ant-ling": {};
	readonly anthropic: {};
	readonly azure: {};
	readonly baseten: {
		"decision-models/baseten-bison-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "decision-models/baseten-bison-latest";
			provider: "baseten";
		};
		"decision-models/baseten-elephant-9b-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "decision-models/baseten-elephant-9b-latest";
			provider: "baseten";
		};
		"decision-models/baseten-groundhog-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "decision-models/baseten-groundhog-latest";
			provider: "baseten";
		};
		"decision-models/baseten-joey-2b-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "decision-models/baseten-joey-2b-latest";
			provider: "baseten";
		};
		"decision-models/baseten-mammoth-27b-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "decision-models/baseten-mammoth-27b-latest";
			provider: "baseten";
		};
	};
	readonly cerebras: {};
	readonly "cloudflare-ai-gateway": {};
	readonly "cloudflare-workers-ai": {
		"@cf/cloudflare/clef": import("./model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
			id: "@cf/cloudflare/clef";
			provider: "cloudflare-workers-ai";
		};
		"@cf/cloudflare/clef-flash": import("./model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
			id: "@cf/cloudflare/clef-flash";
			provider: "cloudflare-workers-ai";
		};
		"@cf/cloudflare/clef-omni": import("./model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
			id: "@cf/cloudflare/clef-omni";
			provider: "cloudflare-workers-ai";
		};
		"typesafe/jev": import("./model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
			id: "typesafe/jev";
			provider: "cloudflare-workers-ai";
		};
		"typesafe/jev-1.14.0": import("./model-types.ts").ClassifierModel<"cloudflare-workers-ai-system-one"> & {
			id: "typesafe/jev-1.14.0";
			provider: "cloudflare-workers-ai";
		};
	};
	readonly deepseek: {};
	readonly fireworks: {};
	readonly "github-copilot": {
		"gpt-6-luna-decisions": import("./model-types.ts").ClassifierModel<"openai-decisions"> & {
			id: "gpt-6-luna-decisions";
			provider: "github-copilot";
		};
		"microsoft-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "microsoft-decision-1";
			provider: "github-copilot";
		};
	};
	readonly google: {};
	readonly "google-ai-ultra": {};
	readonly "google-vertex": {};
	readonly groq: {};
	readonly huggingface: {};
	readonly "kimi-coding": {};
	readonly meta: {};
	readonly minimax: {};
	readonly "minimax-cn": {};
	readonly mistral: {};
	readonly moonshotai: {};
	readonly "moonshotai-cn": {};
	readonly nvidia: {};
	readonly openai: {
		"gpt-6-luna": import("./model-types.ts").ClassifierModel<"openai-decisions"> & {
			id: "gpt-6-luna";
			provider: "openai";
		};
	};
	readonly "openai-codex": {};
	readonly opencode: {
		"gemini-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "gemini-decision-1";
			provider: "opencode";
		};
		"gpt-6-luna-decision": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "gpt-6-luna-decision";
			provider: "opencode";
		};
		"jev-1.13": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "jev-1.13";
			provider: "opencode";
		};
		"jev-1.13-free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "jev-1.13-free";
			provider: "opencode";
		};
		"jev-1.14": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "jev-1.14";
			provider: "opencode";
		};
	};
	readonly "opencode-go": {
		"gemini-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "gemini-decision-1";
			provider: "opencode-go";
		};
		"gpt-6-luna-decision": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "gpt-6-luna-decision";
			provider: "opencode-go";
		};
		"jev-1.14": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "jev-1.14";
			provider: "opencode-go";
		};
	};
	readonly openrouter: {
		"antdigital/lingdt-decision-fast-1.0:free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "antdigital/lingdt-decision-fast-1.0:free";
			provider: "openrouter";
		};
		"baseten/bison-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/bison-1";
			provider: "openrouter";
		};
		"baseten/elephant-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/elephant-1";
			provider: "openrouter";
		};
		"baseten/groundhog-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/groundhog-1";
			provider: "openrouter";
		};
		"baseten/joey-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/joey-1";
			provider: "openrouter";
		};
		"baseten/mammoth-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/mammoth-1";
			provider: "openrouter";
		};
		"cloudflare/clairic": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "cloudflare/clairic";
			provider: "openrouter";
		};
		"cloudflare/clef": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "cloudflare/clef";
			provider: "openrouter";
		};
		"cloudflare/clef-flash": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "cloudflare/clef-flash";
			provider: "openrouter";
		};
		"cloudflare/clef-omni": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "cloudflare/clef-omni";
			provider: "openrouter";
		};
		"google/gemini-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "google/gemini-decision-1";
			provider: "openrouter";
		};
		"heygen/heygen-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "heygen/heygen-decision-1";
			provider: "openrouter";
		};
		"heygen/heygen-decision-1-turbo": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "heygen/heygen-decision-1-turbo";
			provider: "openrouter";
		};
		"jaredpalmer/kev-4b": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "jaredpalmer/kev-4b";
			provider: "openrouter";
		};
		"liquid/d1-ultra": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1-ultra";
			provider: "openrouter";
		};
		"liquid/d1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1.2";
			provider: "openrouter";
		};
		"liquid/d1.2-ultra": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1.2-ultra";
			provider: "openrouter";
		};
		"liquid/d1.3-ultra": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1.3-ultra";
			provider: "openrouter";
		};
		"microsoft/microsoft-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "microsoft/microsoft-decision-1";
			provider: "openrouter";
		};
		"microsoft/microsoft-decision-1.1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "microsoft/microsoft-decision-1.1";
			provider: "openrouter";
		};
		"morph/reflex": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "morph/reflex";
			provider: "openrouter";
		};
		"nace-ai/drex-max": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "nace-ai/drex-max";
			provider: "openrouter";
		};
		"nace-ai/drex-max-finance": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "nace-ai/drex-max-finance";
			provider: "openrouter";
		};
		"nace-ai/drex-v1.5": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "nace-ai/drex-v1.5";
			provider: "openrouter";
		};
		"nace-ai/drex-v2.0": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "nace-ai/drex-v2.0";
			provider: "openrouter";
		};
		"openai/gpt-6-luna-decisions": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "openai/gpt-6-luna-decisions";
			provider: "openrouter";
		};
		"parallel/decisions-fast": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "parallel/decisions-fast";
			provider: "openrouter";
		};
		"perplexity/pplx-decider-flash-v1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-flash-v1.2";
			provider: "openrouter";
		};
		"perplexity/pplx-decider-flash-v1.3:free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-flash-v1.3:free";
			provider: "openrouter";
		};
		"perplexity/pplx-decider-v1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-v1.2";
			provider: "openrouter";
		};
		"perplexity/pplx-decider-v1.3:free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-v1.3:free";
			provider: "openrouter";
		};
		"respan/span-01": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "respan/span-01";
			provider: "openrouter";
		};
		"respan/span-01-lite": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "respan/span-01-lite";
			provider: "openrouter";
		};
		"respan/span-01-lite:free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "respan/span-01-lite:free";
			provider: "openrouter";
		};
		"respan/span-02": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "respan/span-02";
			provider: "openrouter";
		};
		"scaledown/classify-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "scaledown/classify-1";
			provider: "openrouter";
		};
		"togethercomputer/tev1-4b-experimental": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "togethercomputer/tev1-4b-experimental";
			provider: "openrouter";
		};
		"typesafe/jev-1.13": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "typesafe/jev-1.13";
			provider: "openrouter";
		};
		"typesafe/jev-1.14": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "typesafe/jev-1.14";
			provider: "openrouter";
		};
		"upstage/solar-decide": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "upstage/solar-decide";
			provider: "openrouter";
		};
		"upstage/solar-decide-flash": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "upstage/solar-decide-flash";
			provider: "openrouter";
		};
		"~liquid/d1-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~liquid/d1-latest";
			provider: "openrouter";
		};
		"~liquid/d1-ultra-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~liquid/d1-ultra-latest";
			provider: "openrouter";
		};
		"~perplexity/pplx-decider-flash-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~perplexity/pplx-decider-flash-latest";
			provider: "openrouter";
		};
		"~perplexity/pplx-decider-flash-latest:free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~perplexity/pplx-decider-flash-latest:free";
			provider: "openrouter";
		};
		"~perplexity/pplx-decider-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~perplexity/pplx-decider-latest";
			provider: "openrouter";
		};
		"~perplexity/pplx-decider-latest:free": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~perplexity/pplx-decider-latest:free";
			provider: "openrouter";
		};
		"~typesafe/jev-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "~typesafe/jev-latest";
			provider: "openrouter";
		};
	};
	readonly "qwen-token-plan": {};
	readonly "qwen-token-plan-cn": {};
	readonly "qwen-token-plan-individual": {};
	readonly "qwen-token-plan-individual-cn": {};
	readonly together: {};
	readonly typesafe: {
		"jev-latest": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "jev-latest";
			provider: "typesafe";
		};
	};
	readonly "vercel-ai-gateway": {
		"baseten/bison-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/bison-1";
			provider: "vercel-ai-gateway";
		};
		"baseten/elephant-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/elephant-1";
			provider: "vercel-ai-gateway";
		};
		"baseten/groundhog-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/groundhog-1";
			provider: "vercel-ai-gateway";
		};
		"baseten/joey-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/joey-1";
			provider: "vercel-ai-gateway";
		};
		"baseten/mammoth-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "baseten/mammoth-1";
			provider: "vercel-ai-gateway";
		};
		"convaiinnovations/laya": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "convaiinnovations/laya";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "google/gemini-decision-1";
			provider: "vercel-ai-gateway";
		};
		"heygen/heygen-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "heygen/heygen-decision-1";
			provider: "vercel-ai-gateway";
		};
		"heygen/heygen-decision-1-turbo": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "heygen/heygen-decision-1-turbo";
			provider: "vercel-ai-gateway";
		};
		"liquid/d1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1.2";
			provider: "vercel-ai-gateway";
		};
		"liquid/d1.2-ultra": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1.2-ultra";
			provider: "vercel-ai-gateway";
		};
		"liquid/d1.3-ultra": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "liquid/d1.3-ultra";
			provider: "vercel-ai-gateway";
		};
		"microsoft/decision-1.1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "microsoft/decision-1.1";
			provider: "vercel-ai-gateway";
		};
		"microsoft/microsoft-decision-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "microsoft/microsoft-decision-1";
			provider: "vercel-ai-gateway";
		};
		"modaic/mo": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "modaic/mo";
			provider: "vercel-ai-gateway";
		};
		"nace-ai/drex-max-v1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "nace-ai/drex-max-v1.2";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-luna-decisions": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "openai/gpt-6-luna-decisions";
			provider: "vercel-ai-gateway";
		};
		"parallel/parallel-decisions-fast": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "parallel/parallel-decisions-fast";
			provider: "vercel-ai-gateway";
		};
		"perplexity/pplx-decider-flash-v1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-flash-v1.2";
			provider: "vercel-ai-gateway";
		};
		"perplexity/pplx-decider-flash-v1.3": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-flash-v1.3";
			provider: "vercel-ai-gateway";
		};
		"perplexity/pplx-decider-v1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-v1.2";
			provider: "vercel-ai-gateway";
		};
		"perplexity/pplx-decider-v1.3": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "perplexity/pplx-decider-v1.3";
			provider: "vercel-ai-gateway";
		};
		"scaledown/scaledown-classify-1": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "scaledown/scaledown-classify-1";
			provider: "vercel-ai-gateway";
		};
		"subquadratic/subq-snap-1.2": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "subquadratic/subq-snap-1.2";
			provider: "vercel-ai-gateway";
		};
		"typesafe-ai/jev": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "typesafe-ai/jev";
			provider: "vercel-ai-gateway";
		};
		"typesafe-ai/jev-1.13.0": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "typesafe-ai/jev-1.13.0";
			provider: "vercel-ai-gateway";
		};
		"typesafe-ai/jev-1.14.0": import("./model-types.ts").ClassifierModel<"typesafe-system-one"> & {
			id: "typesafe-ai/jev-1.14.0";
			provider: "vercel-ai-gateway";
		};
	};
	readonly xai: {};
	readonly xiaomi: {};
	readonly "xiaomi-token-plan-ams": {};
	readonly "xiaomi-token-plan-cn": {};
	readonly "xiaomi-token-plan-sgp": {};
	readonly zai: {};
	readonly "zai-coding-cn": {};
};
```

</details>

Referenced declarations: [`ClassifierModel`](model-types.md#symbol-classifiermodel).

## Symbol `IMAGE_MODELS`

Kind: value.

[Source declaration](../../../../packages/ai/src/models.generated.ts#L183).

<details>
<summary>Declaration</summary>

```ts
declare const IMAGE_MODELS: {
	readonly "amazon-bedrock": {};
	readonly "ant-ling": {};
	readonly anthropic: {};
	readonly azure: {};
	readonly baseten: {};
	readonly cerebras: {};
	readonly "cloudflare-ai-gateway": {};
	readonly "cloudflare-workers-ai": {};
	readonly deepseek: {};
	readonly fireworks: {};
	readonly "github-copilot": {};
	readonly google: {};
	readonly "google-ai-ultra": {};
	readonly "google-vertex": {};
	readonly groq: {};
	readonly huggingface: {};
	readonly "kimi-coding": {};
	readonly meta: {};
	readonly minimax: {};
	readonly "minimax-cn": {};
	readonly mistral: {};
	readonly moonshotai: {};
	readonly "moonshotai-cn": {};
	readonly nvidia: {};
	readonly openai: {};
	readonly "openai-codex": {};
	readonly opencode: {};
	readonly "opencode-go": {};
	readonly openrouter: {
		"black-forest-labs/flux-3-1-image": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux-3-1-image";
			provider: "openrouter";
		};
		"black-forest-labs/flux-3-image": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux-3-image";
			provider: "openrouter";
		};
		"black-forest-labs/flux-3-image-klein": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux-3-image-klein";
			provider: "openrouter";
		};
		"black-forest-labs/flux.2-flex": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux.2-flex";
			provider: "openrouter";
		};
		"black-forest-labs/flux.2-klein-4b": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux.2-klein-4b";
			provider: "openrouter";
		};
		"black-forest-labs/flux.2-max": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux.2-max";
			provider: "openrouter";
		};
		"black-forest-labs/flux.2-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "black-forest-labs/flux.2-pro";
			provider: "openrouter";
		};
		"bytedance-seed/seedream-4.5": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "bytedance-seed/seedream-4.5";
			provider: "openrouter";
		};
		"bytedance-seed/seedream-5-0-flash": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "bytedance-seed/seedream-5-0-flash";
			provider: "openrouter";
		};
		"bytedance-seed/seedream-5-0-lite": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "bytedance-seed/seedream-5-0-lite";
			provider: "openrouter";
		};
		"bytedance-seed/seedream-5-0-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "bytedance-seed/seedream-5-0-pro";
			provider: "openrouter";
		};
		"bytedance-seed/seedream-5-5": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "bytedance-seed/seedream-5-5";
			provider: "openrouter";
		};
		"google/gemini-2.5-flash-image": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-2.5-flash-image";
			provider: "openrouter";
		};
		"google/gemini-3-pro-image": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-3-pro-image";
			provider: "openrouter";
		};
		"google/gemini-3-pro-image-preview": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-3-pro-image-preview";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-image": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-3.1-flash-image";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-image-preview": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-3.1-flash-image-preview";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-lite-image": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-3.1-flash-lite-image";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-lite-image:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-3.1-flash-lite-image:batch";
			provider: "openrouter";
		};
		"google/gemini-nano-banana-2.1": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-nano-banana-2.1";
			provider: "openrouter";
		};
		"google/gemini-nano-banana-2.1:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-nano-banana-2.1:batch";
			provider: "openrouter";
		};
		"google/gemini-nano-banana-3": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "google/gemini-nano-banana-3";
			provider: "openrouter";
		};
		"krea/k3-edit": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "krea/k3-edit";
			provider: "openrouter";
		};
		"krea/krea-2-large": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "krea/krea-2-large";
			provider: "openrouter";
		};
		"krea/krea-2-medium": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "krea/krea-2-medium";
			provider: "openrouter";
		};
		"krea/krea-2-medium-turbo": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "krea/krea-2-medium-turbo";
			provider: "openrouter";
		};
		"meta/muse-image": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "meta/muse-image";
			provider: "openrouter";
		};
		"microsoft/mai-image-2.6": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "microsoft/mai-image-2.6";
			provider: "openrouter";
		};
		"microsoft/mai-image-2.6-flash": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "microsoft/mai-image-2.6-flash";
			provider: "openrouter";
		};
		"microsoft/mai-image-2.7": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "microsoft/mai-image-2.7";
			provider: "openrouter";
		};
		"microsoft/mai-image-2.7-flash": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "microsoft/mai-image-2.7-flash";
			provider: "openrouter";
		};
		"minimax/minimax-h3-image": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "minimax/minimax-h3-image";
			provider: "openrouter";
		};
		"minimax/minimax-h3-image-highspeed": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "minimax/minimax-h3-image-highspeed";
			provider: "openrouter";
		};
		"openai/gpt-5-image": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openai/gpt-5-image";
			provider: "openrouter";
		};
		"openai/gpt-5.4-image-2": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openai/gpt-5.4-image-2";
			provider: "openrouter";
		};
		"openai/gpt-image-2": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "openai/gpt-image-2";
			provider: "openrouter";
		};
		"openai/gpt-image-2.5-flare": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "openai/gpt-image-2.5-flare";
			provider: "openrouter";
		};
		"openai/gpt-image-2.5-flare:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openai/gpt-image-2.5-flare:batch";
			provider: "openrouter";
		};
		"openai/gpt-image-2.5-sunburst": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "openai/gpt-image-2.5-sunburst";
			provider: "openrouter";
		};
		"openai/gpt-image-2.5-sunburst:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openai/gpt-image-2.5-sunburst:batch";
			provider: "openrouter";
		};
		"openai/gpt-image-2.6-flare": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "openai/gpt-image-2.6-flare";
			provider: "openrouter";
		};
		"openai/gpt-image-2.6-flare:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openai/gpt-image-2.6-flare:batch";
			provider: "openrouter";
		};
		"openai/gpt-image-2.6-sunburst": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "openai/gpt-image-2.6-sunburst";
			provider: "openrouter";
		};
		"openai/gpt-image-2.6-sunburst:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openai/gpt-image-2.6-sunburst:batch";
			provider: "openrouter";
		};
		"openrouter/auto": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openrouter/auto";
			provider: "openrouter";
		};
		"openrouter/auto-beta": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openrouter/auto-beta";
			provider: "openrouter";
		};
		"openrouter/auto-code": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "openrouter/auto-code";
			provider: "openrouter";
		};
		"qwen/qwen-image-2.1-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "qwen/qwen-image-2.1-pro";
			provider: "openrouter";
		};
		"qwen/qwen-image-2.1-turbo": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "qwen/qwen-image-2.1-turbo";
			provider: "openrouter";
		};
		"qwen/qwen-image-3": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "qwen/qwen-image-3";
			provider: "openrouter";
		};
		"qwen/qwen-image-3-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "qwen/qwen-image-3-pro";
			provider: "openrouter";
		};
		"recraft/recraft-v2": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v2";
			provider: "openrouter";
		};
		"recraft/recraft-v3": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v3";
			provider: "openrouter";
		};
		"recraft/recraft-v4": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4";
			provider: "openrouter";
		};
		"recraft/recraft-v4-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-pro";
			provider: "openrouter";
		};
		"recraft/recraft-v4-pro-vector": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-pro-vector";
			provider: "openrouter";
		};
		"recraft/recraft-v4-styles": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-styles";
			provider: "openrouter";
		};
		"recraft/recraft-v4-styles-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-styles-pro";
			provider: "openrouter";
		};
		"recraft/recraft-v4-styles-pro-vector": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-styles-pro-vector";
			provider: "openrouter";
		};
		"recraft/recraft-v4-styles-vector": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-styles-vector";
			provider: "openrouter";
		};
		"recraft/recraft-v4-vector": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4-vector";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-flash": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-flash";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-flash-v2": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-flash-v2";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-pro";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-pro-vector": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-pro-vector";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-utility": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-utility";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-utility-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-utility-pro";
			provider: "openrouter";
		};
		"recraft/recraft-v4.1-vector": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "recraft/recraft-v4.1-vector";
			provider: "openrouter";
		};
		"sourceful/riverflow-v2-fast": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "sourceful/riverflow-v2-fast";
			provider: "openrouter";
		};
		"sourceful/riverflow-v2-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "sourceful/riverflow-v2-pro";
			provider: "openrouter";
		};
		"sourceful/riverflow-v2.5-fast": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "sourceful/riverflow-v2.5-fast";
			provider: "openrouter";
		};
		"sourceful/riverflow-v2.5-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "sourceful/riverflow-v2.5-pro";
			provider: "openrouter";
		};
		"sourceful/riverflow-v2.6-pro": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "sourceful/riverflow-v2.6-pro";
			provider: "openrouter";
		};
		"tencent/hy-image-v3.5-preview": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "tencent/hy-image-v3.5-preview";
			provider: "openrouter";
		};
		"tencent/hy-world-2.1-panorama": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "tencent/hy-world-2.1-panorama";
			provider: "openrouter";
		};
		"x-ai/grok-imagine-image-2.0": import("./model-types.ts").ImageModel<"openrouter-images"> & {
			id: "x-ai/grok-imagine-image-2.0";
			provider: "openrouter";
		};
		"x-ai/grok-imagine-image-2.0:batch": import("./model-types.ts").ImageModel<"openrouter-chat-images"> & {
			id: "x-ai/grok-imagine-image-2.0:batch";
			provider: "openrouter";
		};
	};
	readonly "qwen-token-plan": {};
	readonly "qwen-token-plan-cn": {};
	readonly "qwen-token-plan-individual": {};
	readonly "qwen-token-plan-individual-cn": {};
	readonly together: {};
	readonly typesafe: {};
	readonly "vercel-ai-gateway": {};
	readonly xai: {};
	readonly xiaomi: {};
	readonly "xiaomi-token-plan-ams": {};
	readonly "xiaomi-token-plan-cn": {};
	readonly "xiaomi-token-plan-sgp": {};
	readonly zai: {};
	readonly "zai-coding-cn": {};
};
```

</details>

Referenced declarations: [`ImageModel`](model-types.md#symbol-imagemodel).

## Symbol `MODELS`

Kind: value.

[Source declaration](../../../../packages/ai/src/models.generated.ts#L137).

<details>
<summary>Declaration</summary>

```ts
declare const MODELS: {
	readonly "amazon-bedrock": {
		"amazon.nova-2-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "amazon.nova-2-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"amazon.nova-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "amazon.nova-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"amazon.nova-micro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "amazon.nova-micro-v1:0";
			provider: "amazon-bedrock";
		};
		"amazon.nova-pro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "amazon.nova-pro-v1:0";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-fable-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-fable-5";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-fable-5-1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-fable-5-1";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-fable-5-2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-fable-5-2";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-opus-4-1-20250805-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-opus-4-1-20250805-v1:0";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-opus-4-5-20251101-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-opus-4-5-20251101-v1:0";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-opus-4-6-v1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-opus-4-6-v1";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-opus-4-7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-opus-4-7";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-opus-4-8": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-opus-4-8";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-opus-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-opus-5-5";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-sonnet-4-5-20250929-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-sonnet-4-5-20250929-v1:0";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-sonnet-4-6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-sonnet-4-6";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-sonnet-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-sonnet-5";
			provider: "amazon-bedrock";
		};
		"anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"apac.amazon.nova-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "apac.amazon.nova-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"apac.amazon.nova-micro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "apac.amazon.nova-micro-v1:0";
			provider: "amazon-bedrock";
		};
		"apac.amazon.nova-pro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "apac.amazon.nova-pro-v1:0";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-opus-4-6-v1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-opus-4-6-v1";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-opus-4-7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-opus-4-7";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-opus-4-8": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-opus-4-8";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-opus-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-opus-5";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-opus-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-opus-5-5";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-sonnet-4-5-20250929-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-sonnet-4-5-20250929-v1:0";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-sonnet-4-6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-sonnet-4-6";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-sonnet-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-sonnet-5";
			provider: "amazon-bedrock";
		};
		"au.anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "au.anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"ca.amazon.nova-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "ca.amazon.nova-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"ca.anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "ca.anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"ca.anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "ca.anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"deepseek.v3-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "deepseek.v3-v1:0";
			provider: "amazon-bedrock";
		};
		"deepseek.v3.2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "deepseek.v3.2";
			provider: "amazon-bedrock";
		};
		"eu.amazon.nova-2-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.amazon.nova-2-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.amazon.nova-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.amazon.nova-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.amazon.nova-micro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.amazon.nova-micro-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.amazon.nova-pro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.amazon.nova-pro-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-opus-4-5-20251101-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-opus-4-5-20251101-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-opus-4-6-v1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-opus-4-6-v1";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-opus-4-7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-opus-4-7";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-opus-4-8": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-opus-4-8";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-opus-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-opus-5";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-opus-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-opus-5-5";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-sonnet-4-5-20250929-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-sonnet-4-5-20250929-v1:0";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-sonnet-4-6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-sonnet-4-6";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-sonnet-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-sonnet-5";
			provider: "amazon-bedrock";
		};
		"eu.anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"eu.mistral.pixtral-large-2502-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "eu.mistral.pixtral-large-2502-v1:0";
			provider: "amazon-bedrock";
		};
		"global.amazon.ergo-1.0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.amazon.ergo-1.0";
			provider: "amazon-bedrock";
		};
		"global.amazon.nova-2-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.amazon.nova-2-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-fable-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-fable-5";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-fable-5-1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-fable-5-1";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-fable-5-2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-fable-5-2";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-opus-4-5-20251101-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-opus-4-5-20251101-v1:0";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-opus-4-6-v1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-opus-4-6-v1";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-opus-4-7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-opus-4-7";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-opus-4-8": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-opus-4-8";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-opus-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-opus-5";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-opus-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-opus-5-5";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-sonnet-4-5-20250929-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-sonnet-4-5-20250929-v1:0";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-sonnet-4-6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-sonnet-4-6";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-sonnet-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-sonnet-5";
			provider: "amazon-bedrock";
		};
		"global.anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"global.moonshotai.kimi-k3": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.moonshotai.kimi-k3";
			provider: "amazon-bedrock";
		};
		"global.moonshotai.kimi-k3.1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.moonshotai.kimi-k3.1";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-5.6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-5.6-luna";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-5.6-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-5.6-sol";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-5.6-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-5.6-terra";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6-astra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6-astra";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6-luna";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6-sol";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6.1-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6.1-sol";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6.1-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6.1-terra";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6.2-astra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6.2-astra";
			provider: "amazon-bedrock";
		};
		"global.openai.gpt-6.2-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.openai.gpt-6.2-sol";
			provider: "amazon-bedrock";
		};
		"global.xai.grok-4.6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.xai.grok-4.6";
			provider: "amazon-bedrock";
		};
		"global.xai.grok-4.7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.xai.grok-4.7";
			provider: "amazon-bedrock";
		};
		"global.zai.glm-5.3": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.zai.glm-5.3";
			provider: "amazon-bedrock";
		};
		"global.zai.glm-5.4": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "global.zai.glm-5.4";
			provider: "amazon-bedrock";
		};
		"google.gemma-4-26b-a4b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "google.gemma-4-26b-a4b";
			provider: "amazon-bedrock";
		};
		"google.gemma-4-31b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "google.gemma-4-31b";
			provider: "amazon-bedrock";
		};
		"google.gemma-4-e2b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "google.gemma-4-e2b";
			provider: "amazon-bedrock";
		};
		"in.anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"in.anthropic.claude-opus-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.anthropic.claude-opus-5";
			provider: "amazon-bedrock";
		};
		"in.anthropic.claude-sonnet-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.anthropic.claude-sonnet-5";
			provider: "amazon-bedrock";
		};
		"in.moonshotai.kimi-k3": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.moonshotai.kimi-k3";
			provider: "amazon-bedrock";
		};
		"in.moonshotai.kimi-k3.1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.moonshotai.kimi-k3.1";
			provider: "amazon-bedrock";
		};
		"in.openai.gpt-5.6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.openai.gpt-5.6-luna";
			provider: "amazon-bedrock";
		};
		"in.openai.gpt-5.6-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "in.openai.gpt-5.6-terra";
			provider: "amazon-bedrock";
		};
		"jp.amazon.nova-2-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.amazon.nova-2-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-opus-4-7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-opus-4-7";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-opus-4-8": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-opus-4-8";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-opus-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-opus-5-5";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-sonnet-4-5-20250929-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-sonnet-4-5-20250929-v1:0";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-sonnet-4-6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-sonnet-4-6";
			provider: "amazon-bedrock";
		};
		"jp.anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "jp.anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"meta.llama3-1-70b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "meta.llama3-1-70b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"meta.llama3-1-8b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "meta.llama3-1-8b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"meta.llama3-3-70b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "meta.llama3-3-70b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"meta.llama4-maverick-17b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "meta.llama4-maverick-17b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"meta.llama4-scout-17b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "meta.llama4-scout-17b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"minimax.minimax-m2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "minimax.minimax-m2";
			provider: "amazon-bedrock";
		};
		"minimax.minimax-m2.1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "minimax.minimax-m2.1";
			provider: "amazon-bedrock";
		};
		"minimax.minimax-m2.5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "minimax.minimax-m2.5";
			provider: "amazon-bedrock";
		};
		"mistral.devstral-2-123b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.devstral-2-123b";
			provider: "amazon-bedrock";
		};
		"mistral.magistral-small-2509": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.magistral-small-2509";
			provider: "amazon-bedrock";
		};
		"mistral.ministral-3-14b-instruct": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.ministral-3-14b-instruct";
			provider: "amazon-bedrock";
		};
		"mistral.ministral-3-3b-instruct": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.ministral-3-3b-instruct";
			provider: "amazon-bedrock";
		};
		"mistral.ministral-3-8b-instruct": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.ministral-3-8b-instruct";
			provider: "amazon-bedrock";
		};
		"mistral.mistral-large-3-675b-instruct": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.mistral-large-3-675b-instruct";
			provider: "amazon-bedrock";
		};
		"mistral.pixtral-large-2502-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.pixtral-large-2502-v1:0";
			provider: "amazon-bedrock";
		};
		"mistral.voxtral-mini-3b-2507": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.voxtral-mini-3b-2507";
			provider: "amazon-bedrock";
		};
		"mistral.voxtral-small-24b-2507": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "mistral.voxtral-small-24b-2507";
			provider: "amazon-bedrock";
		};
		"moonshot.kimi-k2-thinking": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "moonshot.kimi-k2-thinking";
			provider: "amazon-bedrock";
		};
		"moonshotai.kimi-k2.5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "moonshotai.kimi-k2.5";
			provider: "amazon-bedrock";
		};
		"nvidia.nemotron-nano-12b-v2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "nvidia.nemotron-nano-12b-v2";
			provider: "amazon-bedrock";
		};
		"nvidia.nemotron-nano-3-30b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "nvidia.nemotron-nano-3-30b";
			provider: "amazon-bedrock";
		};
		"nvidia.nemotron-nano-9b-v2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "nvidia.nemotron-nano-9b-v2";
			provider: "amazon-bedrock";
		};
		"nvidia.nemotron-super-3-120b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "nvidia.nemotron-super-3-120b";
			provider: "amazon-bedrock";
		};
		"openai.gpt-5.4": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-5.4";
			provider: "amazon-bedrock";
		};
		"openai.gpt-5.5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-5.5";
			provider: "amazon-bedrock";
		};
		"openai.gpt-5.6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-5.6-luna";
			provider: "amazon-bedrock";
		};
		"openai.gpt-5.6-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-5.6-sol";
			provider: "amazon-bedrock";
		};
		"openai.gpt-5.6-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-5.6-terra";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6-astra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6-astra";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6-luna";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6-sol";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6.1-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6.1-sol";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6.1-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6.1-terra";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6.2-astra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6.2-astra";
			provider: "amazon-bedrock";
		};
		"openai.gpt-6.2-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-6.2-sol";
			provider: "amazon-bedrock";
		};
		"openai.gpt-oss-120b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-oss-120b";
			provider: "amazon-bedrock";
		};
		"openai.gpt-oss-120b-1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-oss-120b-1:0";
			provider: "amazon-bedrock";
		};
		"openai.gpt-oss-20b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-oss-20b";
			provider: "amazon-bedrock";
		};
		"openai.gpt-oss-20b-1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-oss-20b-1:0";
			provider: "amazon-bedrock";
		};
		"openai.gpt-oss-safeguard-120b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-oss-safeguard-120b";
			provider: "amazon-bedrock";
		};
		"openai.gpt-oss-safeguard-20b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "openai.gpt-oss-safeguard-20b";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-235b-a22b-2507-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-235b-a22b-2507-v1:0";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-32b-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-32b-v1:0";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-coder-30b-a3b-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-coder-30b-a3b-v1:0";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-coder-480b-a35b-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-coder-480b-a35b-v1:0";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-coder-next": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-coder-next";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-next-80b-a3b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-next-80b-a3b";
			provider: "amazon-bedrock";
		};
		"qwen.qwen3-vl-235b-a22b": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "qwen.qwen3-vl-235b-a22b";
			provider: "amazon-bedrock";
		};
		"us-gov.openai.gpt-oss-120b-1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us-gov.openai.gpt-oss-120b-1:0";
			provider: "amazon-bedrock";
		};
		"us-gov.openai.gpt-oss-20b-1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us-gov.openai.gpt-oss-20b-1:0";
			provider: "amazon-bedrock";
		};
		"us.amazon.ergo-1.0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.amazon.ergo-1.0";
			provider: "amazon-bedrock";
		};
		"us.amazon.nova-2-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.amazon.nova-2-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"us.amazon.nova-lite-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.amazon.nova-lite-v1:0";
			provider: "amazon-bedrock";
		};
		"us.amazon.nova-micro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.amazon.nova-micro-v1:0";
			provider: "amazon-bedrock";
		};
		"us.amazon.nova-pro-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.amazon.nova-pro-v1:0";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-fable-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-fable-5";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-fable-5-1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-fable-5-1";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-fable-5-2": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-fable-5-2";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-haiku-4-5-20251001-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-haiku-4-5-20251001-v1:0";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-haiku-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-haiku-5-5";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-4-1-20250805-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-4-1-20250805-v1:0";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-4-5-20251101-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-4-5-20251101-v1:0";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-4-6-v1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-4-6-v1";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-4-7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-4-7";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-4-8": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-4-8";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-5";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-opus-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-opus-5-5";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-sonnet-4-5-20250929-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-sonnet-4-6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-sonnet-4-6";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-sonnet-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-sonnet-5";
			provider: "amazon-bedrock";
		};
		"us.anthropic.claude-sonnet-5-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.anthropic.claude-sonnet-5-5";
			provider: "amazon-bedrock";
		};
		"us.meta.llama3-1-70b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.meta.llama3-1-70b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"us.meta.llama3-1-8b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.meta.llama3-1-8b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"us.meta.llama3-3-70b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.meta.llama3-3-70b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"us.meta.llama4-maverick-17b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.meta.llama4-maverick-17b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"us.meta.llama4-scout-17b-instruct-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.meta.llama4-scout-17b-instruct-v1:0";
			provider: "amazon-bedrock";
		};
		"us.mistral.pixtral-large-2502-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.mistral.pixtral-large-2502-v1:0";
			provider: "amazon-bedrock";
		};
		"us.moonshotai.kimi-k3": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.moonshotai.kimi-k3";
			provider: "amazon-bedrock";
		};
		"us.moonshotai.kimi-k3.1": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.moonshotai.kimi-k3.1";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-5.4": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-5.4";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-5.5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-5.5";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-5.6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-5.6-luna";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-5.6-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-5.6-sol";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-5.6-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-5.6-terra";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6-astra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6-astra";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6-luna": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6-luna";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6-sol";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6.1-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6.1-sol";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6.1-terra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6.1-terra";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6.2-astra": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6.2-astra";
			provider: "amazon-bedrock";
		};
		"us.openai.gpt-6.2-sol": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.openai.gpt-6.2-sol";
			provider: "amazon-bedrock";
		};
		"us.writer.palmyra-x4-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.writer.palmyra-x4-v1:0";
			provider: "amazon-bedrock";
		};
		"us.writer.palmyra-x5-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.writer.palmyra-x5-v1:0";
			provider: "amazon-bedrock";
		};
		"us.xai.grok-4.6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.xai.grok-4.6";
			provider: "amazon-bedrock";
		};
		"us.xai.grok-4.7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.xai.grok-4.7";
			provider: "amazon-bedrock";
		};
		"us.zai.glm-5.3": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.zai.glm-5.3";
			provider: "amazon-bedrock";
		};
		"us.zai.glm-5.4": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "us.zai.glm-5.4";
			provider: "amazon-bedrock";
		};
		"writer.palmyra-x4-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "writer.palmyra-x4-v1:0";
			provider: "amazon-bedrock";
		};
		"writer.palmyra-x5-v1:0": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "writer.palmyra-x5-v1:0";
			provider: "amazon-bedrock";
		};
		"xai.grok-4.3": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "xai.grok-4.3";
			provider: "amazon-bedrock";
		};
		"xai.grok-4.6": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "xai.grok-4.6";
			provider: "amazon-bedrock";
		};
		"zai.glm-4.7": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "zai.glm-4.7";
			provider: "amazon-bedrock";
		};
		"zai.glm-4.7-flash": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "zai.glm-4.7-flash";
			provider: "amazon-bedrock";
		};
		"zai.glm-5": import("./model-types.ts").Model<"bedrock-converse-stream"> & {
			id: "zai.glm-5";
			provider: "amazon-bedrock";
		};
	};
	readonly "ant-ling": {
		"Ling-3.0-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Ling-3.0-flash";
			provider: "ant-ling";
		};
		"Ling-3.0-flash-VL": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Ling-3.0-flash-VL";
			provider: "ant-ling";
		};
		"Ling-3.0-tiny": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Ling-3.0-tiny";
			provider: "ant-ling";
		};
		"Ling-3.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Ling-3.1-flash";
			provider: "ant-ling";
		};
		"Ling-3.2-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Ling-3.2-flash";
			provider: "ant-ling";
		};
	};
	readonly anthropic: {
		"claude-fable-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5";
			provider: "anthropic";
		};
		"claude-fable-5-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5-1";
			provider: "anthropic";
		};
		"claude-fable-5-2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5-2";
			provider: "anthropic";
		};
		"claude-haiku-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-4-5";
			provider: "anthropic";
		};
		"claude-haiku-4-5-20251001": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-4-5-20251001";
			provider: "anthropic";
		};
		"claude-haiku-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-5-5";
			provider: "anthropic";
		};
		"claude-opus-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-5";
			provider: "anthropic";
		};
		"claude-opus-4-5-20251101": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-5-20251101";
			provider: "anthropic";
		};
		"claude-opus-4-6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-6";
			provider: "anthropic";
		};
		"claude-opus-4-7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-7";
			provider: "anthropic";
		};
		"claude-opus-4-8": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-8";
			provider: "anthropic";
		};
		"claude-opus-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5";
			provider: "anthropic";
		};
		"claude-opus-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5-5";
			provider: "anthropic";
		};
		"claude-sonnet-4-6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-4-6";
			provider: "anthropic";
		};
		"claude-sonnet-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5";
			provider: "anthropic";
		};
		"claude-sonnet-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5-5";
			provider: "anthropic";
		};
	};
	readonly azure: {
		"chat-latest": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "chat-latest";
			provider: "azure";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "azure";
		};
		"gpt-4.1": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-4.1";
			provider: "azure";
		};
		"gpt-4.1-mini": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-4.1-mini";
			provider: "azure";
		};
		"gpt-4o": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-4o";
			provider: "azure";
		};
		"gpt-4o-2024-08-06": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-4o-2024-08-06";
			provider: "azure";
		};
		"gpt-4o-2024-11-20": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-4o-2024-11-20";
			provider: "azure";
		};
		"gpt-4o-mini": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-4o-mini";
			provider: "azure";
		};
		"gpt-5": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5";
			provider: "azure";
		};
		"gpt-5-mini": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5-mini";
			provider: "azure";
		};
		"gpt-5-nano": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5-nano";
			provider: "azure";
		};
		"gpt-5-pro": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5-pro";
			provider: "azure";
		};
		"gpt-5.1": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.1";
			provider: "azure";
		};
		"gpt-5.2": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.2";
			provider: "azure";
		};
		"gpt-5.2-pro": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.2-pro";
			provider: "azure";
		};
		"gpt-5.3-codex": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.3-codex";
			provider: "azure";
		};
		"gpt-5.4": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.4";
			provider: "azure";
		};
		"gpt-5.4-mini": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.4-mini";
			provider: "azure";
		};
		"gpt-5.4-nano": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.4-nano";
			provider: "azure";
		};
		"gpt-5.4-pro": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.4-pro";
			provider: "azure";
		};
		"gpt-5.5": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.5";
			provider: "azure";
		};
		"gpt-5.5-pro": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.5-pro";
			provider: "azure";
		};
		"gpt-5.6-cyber": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.6-cyber";
			provider: "azure";
		};
		"gpt-5.6-luna": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.6-luna";
			provider: "azure";
		};
		"gpt-5.6-sol": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.6-sol";
			provider: "azure";
		};
		"gpt-5.6-terra": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-5.6-terra";
			provider: "azure";
		};
		"gpt-6-astra": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6-astra";
			provider: "azure";
		};
		"gpt-6-astra-healthcare": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6-astra-healthcare";
			provider: "azure";
		};
		"gpt-6-cyber": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6-cyber";
			provider: "azure";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6-luna";
			provider: "azure";
		};
		"gpt-6-sol": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6-sol";
			provider: "azure";
		};
		"gpt-6.1-sol": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.1-sol";
			provider: "azure";
		};
		"gpt-6.1-sol-healthcare": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.1-sol-healthcare";
			provider: "azure";
		};
		"gpt-6.1-terra": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.1-terra";
			provider: "azure";
		};
		"gpt-6.2-astra": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.2-astra";
			provider: "azure";
		};
		"gpt-6.2-astra-healthcare": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.2-astra-healthcare";
			provider: "azure";
		};
		"gpt-6.2-sol": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.2-sol";
			provider: "azure";
		};
		"gpt-6.2-sol-healthcare": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.2-sol-healthcare";
			provider: "azure";
		};
		"gpt-6.3-astra": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-6.3-astra";
			provider: "azure";
		};
		"gpt-daybreak-blue-latest": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-daybreak-blue-latest";
			provider: "azure";
		};
		"gpt-daybreak-red-latest": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "gpt-daybreak-red-latest";
			provider: "azure";
		};
		o3: import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "o3";
			provider: "azure";
		};
		"o3-pro": import("./model-types.ts").Model<"azure-openai-responses"> & {
			id: "o3-pro";
			provider: "azure";
		};
	};
	readonly baseten: {
		"deepseek-ai/DeepSeek-V4-Pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4-Pro-0813";
			provider: "baseten";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash-1017";
			provider: "baseten";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash-1017-Fast";
			provider: "baseten";
		};
		"meta-models/muse-spark-open": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-models/muse-spark-open";
			provider: "baseten";
		};
		"moonshotai/Kimi-K3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K3";
			provider: "baseten";
		};
		"moonshotai/Kimi-K3.1-Pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K3.1-Pro";
			provider: "baseten";
		};
		"nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B";
			provider: "baseten";
		};
		"openai/gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-120b";
			provider: "baseten";
		};
		"reflection/Beam-1.0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "reflection/Beam-1.0";
			provider: "baseten";
		};
		"zai-org/GLM-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.2";
			provider: "baseten";
		};
		"zai-org/GLM-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3";
			provider: "baseten";
		};
		"zai-org/GLM-5.3-Fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3-Fast";
			provider: "baseten";
		};
		"zai-org/GLM-5.3-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3-Flash";
			provider: "baseten";
		};
		"zai-org/GLM-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.4";
			provider: "baseten";
		};
	};
	readonly cerebras: {
		"gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "gpt-oss-120b";
			provider: "cerebras";
		};
		"qwen-3.8-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen-3.8-27b";
			provider: "cerebras";
		};
	};
	readonly "cloudflare-ai-gateway": {
		"claude-fable-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-fable-5-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5-1";
			provider: "cloudflare-ai-gateway";
		};
		"claude-fable-5-2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5-2";
			provider: "cloudflare-ai-gateway";
		};
		"claude-haiku-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-4-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-haiku-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-5-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-opus-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-opus-4-6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-6";
			provider: "cloudflare-ai-gateway";
		};
		"claude-opus-4-7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-7";
			provider: "cloudflare-ai-gateway";
		};
		"claude-opus-4-8": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-8";
			provider: "cloudflare-ai-gateway";
		};
		"claude-opus-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-opus-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-sonnet-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-4-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-sonnet-4-6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-4-6";
			provider: "cloudflare-ai-gateway";
		};
		"claude-sonnet-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5";
			provider: "cloudflare-ai-gateway";
		};
		"claude-sonnet-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5-5";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-4.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4.1";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-4.1-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4.1-mini";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-4.1-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4.1-nano";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-4o": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4o";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-4o-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4o-mini";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-mini";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-nano";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.1";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.4": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.4-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-mini";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.4-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-nano";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.4-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-pro";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.5";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.5-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.5-pro";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-luna";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-sol";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-5.6-terra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-terra";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-astra";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-luna";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-sol";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6.1-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-sol";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6.1-terra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-terra";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6.2-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-astra";
			provider: "cloudflare-ai-gateway";
		};
		"gpt-6.2-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-sol";
			provider: "cloudflare-ai-gateway";
		};
		o3: import("./model-types.ts").Model<"openai-responses"> & {
			id: "o3";
			provider: "cloudflare-ai-gateway";
		};
		"o3-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "o3-mini";
			provider: "cloudflare-ai-gateway";
		};
		"o4-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "o4-mini";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/daily-co/phonellm-mini-alpha-2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/daily-co/phonellm-mini-alpha-2";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/deepseek-ai/deepseek-v4.1-flash-1017";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/google/gemma-4-26b-a4b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/google/gemma-4-26b-a4b-it";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/ibm-granite/granite-4.0-h-micro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/ibm-granite/granite-4.0-h-micro";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/meta/llama-3.3-70b-instruct-fp8-fast";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/meta/llama-4-scout-17b-16e-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/meta/llama-4-scout-17b-16e-instruct";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/mistralai/mistral-small-3.1-24b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/mistralai/mistral-small-3.1-24b-instruct";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/openai/gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/openai/gpt-oss-120b";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/openai/gpt-oss-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/openai/gpt-oss-20b";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/qwen/qwen3.8-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/qwen/qwen3.8-27b";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/thinkingmachines/inkling-2-small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/thinkingmachines/inkling-2-small";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/zai-org/glm-4.7-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/zai-org/glm-4.7-flash";
			provider: "cloudflare-ai-gateway";
		};
		"workers-ai/@cf/zai-org/glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "workers-ai/@cf/zai-org/glm-5.3";
			provider: "cloudflare-ai-gateway";
		};
	};
	readonly "cloudflare-workers-ai": {
		"@cf/daily-co/phonellm-mini-alpha-2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/daily-co/phonellm-mini-alpha-2";
			provider: "cloudflare-workers-ai";
		};
		"@cf/deepseek-ai/deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
			provider: "cloudflare-workers-ai";
		};
		"@cf/google/gemma-4-26b-a4b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/google/gemma-4-26b-a4b-it";
			provider: "cloudflare-workers-ai";
		};
		"@cf/ibm-granite/granite-4.0-h-micro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/ibm-granite/granite-4.0-h-micro";
			provider: "cloudflare-workers-ai";
		};
		"@cf/meta/llama-3.3-70b-instruct-fp8-fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
			provider: "cloudflare-workers-ai";
		};
		"@cf/meta/llama-4-scout-17b-16e-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/meta/llama-4-scout-17b-16e-instruct";
			provider: "cloudflare-workers-ai";
		};
		"@cf/mistralai/mistral-small-3.1-24b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/mistralai/mistral-small-3.1-24b-instruct";
			provider: "cloudflare-workers-ai";
		};
		"@cf/openai/gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/openai/gpt-oss-120b";
			provider: "cloudflare-workers-ai";
		};
		"@cf/openai/gpt-oss-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/openai/gpt-oss-20b";
			provider: "cloudflare-workers-ai";
		};
		"@cf/qwen/qwen3.8-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/qwen/qwen3.8-27b";
			provider: "cloudflare-workers-ai";
		};
		"@cf/thinkingmachines/inkling-2-small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/thinkingmachines/inkling-2-small";
			provider: "cloudflare-workers-ai";
		};
		"@cf/zai-org/glm-4.7-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/zai-org/glm-4.7-flash";
			provider: "cloudflare-workers-ai";
		};
		"@cf/zai-org/glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "@cf/zai-org/glm-5.3";
			provider: "cloudflare-workers-ai";
		};
	};
	readonly deepseek: {
		"deepseek-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-flash";
			provider: "deepseek";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "deepseek";
		};
	};
	readonly fireworks: {
		"accounts/fireworks/models/deepseek-v4p1-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/deepseek-v4p1-flash";
			provider: "fireworks";
		};
		"accounts/fireworks/models/deepseek-v4p1-flash-1017": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/deepseek-v4p1-flash-1017";
			provider: "fireworks";
		};
		"accounts/fireworks/models/ember-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/ember-1";
			provider: "fireworks";
		};
		"accounts/fireworks/models/glm-5p3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/models/glm-5p3";
			provider: "fireworks";
		};
		"accounts/fireworks/models/glm-5p3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/models/glm-5p3-flash";
			provider: "fireworks";
		};
		"accounts/fireworks/models/hy4-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/hy4-flash";
			provider: "fireworks";
		};
		"accounts/fireworks/models/inkling-2-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/inkling-2-mini";
			provider: "fireworks";
		};
		"accounts/fireworks/models/inkling-2-small": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/inkling-2-small";
			provider: "fireworks";
		};
		"accounts/fireworks/models/kimi-k3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/models/kimi-k3";
			provider: "fireworks";
		};
		"accounts/fireworks/models/kimi-k3p1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/models/kimi-k3p1-pro";
			provider: "fireworks";
		};
		"accounts/fireworks/models/minimax-m3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/minimax-m3";
			provider: "fireworks";
		};
		"accounts/fireworks/models/minimax-m3p1-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/minimax-m3p1-flash";
			provider: "fireworks";
		};
		"accounts/fireworks/models/muse-spark-open": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/muse-spark-open";
			provider: "fireworks";
		};
		"accounts/fireworks/models/nemotron-3-ultra-nvfp4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/nemotron-3-ultra-nvfp4";
			provider: "fireworks";
		};
		"accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b";
			provider: "fireworks";
		};
		"accounts/fireworks/models/qwen3p8-2p4t-a95b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/qwen3p8-2p4t-a95b";
			provider: "fireworks";
		};
		"accounts/fireworks/models/qwen3p8-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/qwen3p8-max";
			provider: "fireworks";
		};
		"accounts/fireworks/models/qwen4-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/qwen4-max";
			provider: "fireworks";
		};
		"accounts/fireworks/models/ultramarine-1-flash-us": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/models/ultramarine-1-flash-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-flash-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-flash-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-flex-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-1017-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-1017-us": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-1017-us-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-1017-us-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-us": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/deepseek-v4p1-flash-us-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/deepseek-v4p1-flash-us-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/ember-1-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/ember-1-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-fast";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flash-flex": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flash-flex";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flash-flex-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flash-flex-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flash-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flash-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flash-us": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flash-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flash-us-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flash-us-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flex": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flex";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-flex-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-flex-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-us": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-5p3-us-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-5p3-us-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-fast-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-fast-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-flash-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-flash-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/glm-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/glm-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/hy4-flash-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/hy4-flash-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/inkling-2-mini-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/inkling-2-mini-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-fast-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/kimi-fast-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3-fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3-fast";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3-us": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3-us-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3-us-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3p1-pro-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3p1-pro-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3p1-pro-ultrafast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3p1-pro-ultrafast";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3p1-pro-us": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3p1-pro-us";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-k3p1-pro-us-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "accounts/fireworks/routers/kimi-k3p1-pro-us-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/kimi-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/kimi-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/minimax-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/minimax-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/muse-spark-open-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/muse-spark-open-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/nemotron-3-ultra-nvfp4-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/nemotron-3-ultra-nvfp4-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/nemotron-lightning-3p5-30b-a3b-spot";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/qwen-max-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/qwen-max-latest";
			provider: "fireworks";
		};
		"accounts/fireworks/routers/qwen4-max-spot": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "accounts/fireworks/routers/qwen4-max-spot";
			provider: "fireworks";
		};
	};
	readonly "github-copilot": {
		"claude-fable-5.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5.1";
			provider: "github-copilot";
		};
		"claude-fable-5.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5.2";
			provider: "github-copilot";
		};
		"claude-haiku-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-4.5";
			provider: "github-copilot";
		};
		"claude-haiku-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-5.5";
			provider: "github-copilot";
		};
		"claude-opus-4.8": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4.8";
			provider: "github-copilot";
		};
		"claude-opus-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5.5";
			provider: "github-copilot";
		};
		"claude-sonnet-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-4.6";
			provider: "github-copilot";
		};
		"claude-sonnet-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5";
			provider: "github-copilot";
		};
		"claude-sonnet-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5.5";
			provider: "github-copilot";
		};
		"gemini-4-carbon": import("./model-types.ts").Model<"openai-completions"> & {
			id: "gemini-4-carbon";
			provider: "github-copilot";
		};
		"gemini-4-hydrogen": import("./model-types.ts").Model<"openai-completions"> & {
			id: "gemini-4-hydrogen";
			provider: "github-copilot";
		};
		"gemini-4-neon": import("./model-types.ts").Model<"openai-completions"> & {
			id: "gemini-4-neon";
			provider: "github-copilot";
		};
		"gpt-5.3-codex": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.3-codex";
			provider: "github-copilot";
		};
		"gpt-5.4-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-nano";
			provider: "github-copilot";
		};
		"gpt-5.6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-luna";
			provider: "github-copilot";
		};
		"gpt-5.6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-sol";
			provider: "github-copilot";
		};
		"gpt-6-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-astra";
			provider: "github-copilot";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-luna";
			provider: "github-copilot";
		};
		"gpt-6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-sol";
			provider: "github-copilot";
		};
		"gpt-6.1-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-sol";
			provider: "github-copilot";
		};
		"gpt-6.1-terra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-terra";
			provider: "github-copilot";
		};
		"gpt-6.2-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-astra";
			provider: "github-copilot";
		};
		"gpt-6.2-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-sol";
			provider: "github-copilot";
		};
		"grok-4.5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.5";
			provider: "github-copilot";
		};
		"grok-4.7": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.7";
			provider: "github-copilot";
		};
		"mai-code-1.1-flash": import("./model-types.ts").Model<"openai-responses"> & {
			id: "mai-code-1.1-flash";
			provider: "github-copilot";
		};
		"mai-code-2": import("./model-types.ts").Model<"openai-responses"> & {
			id: "mai-code-2";
			provider: "github-copilot";
		};
		"mai-code-2-flash": import("./model-types.ts").Model<"openai-responses"> & {
			id: "mai-code-2-flash";
			provider: "github-copilot";
		};
	};
	readonly google: {
		"deep-research-max-preview-04-2026": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "deep-research-max-preview-04-2026";
			provider: "google";
		};
		"deep-research-preview-04-2026": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "deep-research-preview-04-2026";
			provider: "google";
		};
		"gemini-2.5-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-2.5-flash";
			provider: "google";
		};
		"gemini-2.5-flash-lite": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-2.5-flash-lite";
			provider: "google";
		};
		"gemini-2.5-pro": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-2.5-pro";
			provider: "google";
		};
		"gemini-3-flash-preview": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3-flash-preview";
			provider: "google";
		};
		"gemini-3.1-flash-lite": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.1-flash-lite";
			provider: "google";
		};
		"gemini-3.1-pro-preview": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.1-pro-preview";
			provider: "google";
		};
		"gemini-3.1-pro-preview-customtools": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.1-pro-preview-customtools";
			provider: "google";
		};
		"gemini-3.5-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.5-flash";
			provider: "google";
		};
		"gemini-3.5-flash-lite": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.5-flash-lite";
			provider: "google";
		};
		"gemini-3.6-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.6-flash";
			provider: "google";
		};
		"gemini-3.7-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.7-flash";
			provider: "google";
		};
		"gemini-3.8-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.8-flash";
			provider: "google";
		};
		"gemini-4-argon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-argon";
			provider: "google";
		};
		"gemini-4-carbon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-carbon";
			provider: "google";
		};
		"gemini-4-hydrogen": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-hydrogen";
			provider: "google";
		};
		"gemini-4-neon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-neon";
			provider: "google";
		};
		"gemini-flash-latest": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-flash-latest";
			provider: "google";
		};
		"gemini-flash-lite-latest": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-flash-lite-latest";
			provider: "google";
		};
		"gemini-pro-latest": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-pro-latest";
			provider: "google";
		};
		"gemini-robotics-er-2-preview": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-robotics-er-2-preview";
			provider: "google";
		};
		"gemma-4-26b-a4b-it": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemma-4-26b-a4b-it";
			provider: "google";
		};
		"gemma-4-31b-it": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemma-4-31b-it";
			provider: "google";
		};
	};
	readonly "google-ai-ultra": {
		"gemini-3.5-flash-lite": import("./model-types.ts").Model<"google-interactions"> & {
			id: "gemini-3.5-flash-lite";
			provider: "google-ai-ultra";
		};
		"gemini-4-carbon": import("./model-types.ts").Model<"google-interactions"> & {
			id: "gemini-4-carbon";
			provider: "google-ai-ultra";
		};
		"gemini-4-hydrogen": import("./model-types.ts").Model<"google-interactions"> & {
			id: "gemini-4-hydrogen";
			provider: "google-ai-ultra";
		};
		"gemini-4-neon": import("./model-types.ts").Model<"google-interactions"> & {
			id: "gemini-4-neon";
			provider: "google-ai-ultra";
		};
	};
	readonly "google-vertex": {
		"gemini-3-flash-preview": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3-flash-preview";
			provider: "google-vertex";
		};
		"gemini-3.1-flash-lite": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.1-flash-lite";
			provider: "google-vertex";
		};
		"gemini-3.1-pro-preview": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.1-pro-preview";
			provider: "google-vertex";
		};
		"gemini-3.1-pro-preview-customtools": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.1-pro-preview-customtools";
			provider: "google-vertex";
		};
		"gemini-3.5-flash": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.5-flash";
			provider: "google-vertex";
		};
		"gemini-3.5-flash-lite": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.5-flash-lite";
			provider: "google-vertex";
		};
		"gemini-3.6-flash": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.6-flash";
			provider: "google-vertex";
		};
		"gemini-3.7-flash": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.7-flash";
			provider: "google-vertex";
		};
		"gemini-3.8-flash": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-3.8-flash";
			provider: "google-vertex";
		};
		"gemini-4-argon": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-4-argon";
			provider: "google-vertex";
		};
		"gemini-4-carbon": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-4-carbon";
			provider: "google-vertex";
		};
		"gemini-4-hydrogen": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-4-hydrogen";
			provider: "google-vertex";
		};
		"gemini-4-neon": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-4-neon";
			provider: "google-vertex";
		};
		"gemini-robotics-er-2-preview": import("./model-types.ts").Model<"google-vertex"> & {
			id: "gemini-robotics-er-2-preview";
			provider: "google-vertex";
		};
	};
	readonly groq: {
		"openai/gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-120b";
			provider: "groq";
		};
		"openai/gpt-oss-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-20b";
			provider: "groq";
		};
		"openai/gpt-oss-safeguard-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-safeguard-20b";
			provider: "groq";
		};
		"qwen/qwen3.8-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-27b";
			provider: "groq";
		};
	};
	readonly huggingface: {
		"Amazon-FMR/Ergo": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Amazon-FMR/Ergo";
			provider: "huggingface";
		};
		"CohereLabs/command-a-plus-05-2026-bf16": import("./model-types.ts").Model<"openai-completions"> & {
			id: "CohereLabs/command-a-plus-05-2026-bf16";
			provider: "huggingface";
		};
		"LiquidAI/LFM2.5-24B-A2B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "LiquidAI/LFM2.5-24B-A2B";
			provider: "huggingface";
		};
		"LiquidAI/LFM3-1.7B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "LiquidAI/LFM3-1.7B";
			provider: "huggingface";
		};
		"MiniMaxAI/MiniMax-M2.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "MiniMaxAI/MiniMax-M2.5";
			provider: "huggingface";
		};
		"MiniMaxAI/MiniMax-M2.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "MiniMaxAI/MiniMax-M2.7";
			provider: "huggingface";
		};
		"MiniMaxAI/MiniMax-M3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "MiniMaxAI/MiniMax-M3";
			provider: "huggingface";
		};
		"MiniMaxAI/MiniMax-M3.1-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "MiniMaxAI/MiniMax-M3.1-Flash";
			provider: "huggingface";
		};
		"Qwen/Qwen2.5-72B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen2.5-72B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3-14B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-14B";
			provider: "huggingface";
		};
		"Qwen/Qwen3-235B-A22B-Instruct-2507": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-235B-A22B-Instruct-2507";
			provider: "huggingface";
		};
		"Qwen/Qwen3-30B-A3B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-30B-A3B";
			provider: "huggingface";
		};
		"Qwen/Qwen3-30B-A3B-Instruct-2507": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-30B-A3B-Instruct-2507";
			provider: "huggingface";
		};
		"Qwen/Qwen3-32B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-32B";
			provider: "huggingface";
		};
		"Qwen/Qwen3-Coder-30B-A3B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-Coder-30B-A3B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3-Coder-480B-A35B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-Coder-480B-A35B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3-Coder-Next": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-Coder-Next";
			provider: "huggingface";
		};
		"Qwen/Qwen3-Next-80B-A3B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-Next-80B-A3B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3-VL-235B-A22B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-VL-235B-A22B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3-VL-30B-A3B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-VL-30B-A3B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3-VL-8B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3-VL-8B-Instruct";
			provider: "huggingface";
		};
		"Qwen/Qwen3.5-27B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.5-27B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.5-35B-A3B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.5-35B-A3B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.5-397B-A17B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.5-397B-A17B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.5-9B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.5-9B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.6-27B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.6-27B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.6-35B-A3B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.6-35B-A3B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.8-2.4T-A95B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.8-2.4T-A95B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.8-27B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.8-27B";
			provider: "huggingface";
		};
		"Qwen/Qwen3.8-Flash-Next": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.8-Flash-Next";
			provider: "huggingface";
		};
		"Qwen/Qwen4-35B-A3B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen4-35B-A3B";
			provider: "huggingface";
		};
		"RadixArk/DaisyRose-27B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "RadixArk/DaisyRose-27B";
			provider: "huggingface";
		};
		"RekaAI/reka-edge-2603": import("./model-types.ts").Model<"openai-completions"> & {
			id: "RekaAI/reka-edge-2603";
			provider: "huggingface";
		};
		"XiaomiMiMo/MiMo-V2.6-Flash-MOPD": import("./model-types.ts").Model<"openai-completions"> & {
			id: "XiaomiMiMo/MiMo-V2.6-Flash-MOPD";
			provider: "huggingface";
		};
		"XiaomiMiMo/MiMo-V2.6-Flash-RL": import("./model-types.ts").Model<"openai-completions"> & {
			id: "XiaomiMiMo/MiMo-V2.6-Flash-RL";
			provider: "huggingface";
		};
		"XiaomiMiMo/MiMo-V2.6-Pro-RL": import("./model-types.ts").Model<"openai-completions"> & {
			id: "XiaomiMiMo/MiMo-V2.6-Pro-RL";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V3";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V3.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V3.1";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V3.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V3.2";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4-Flash";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4-Flash-0731": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4-Flash-0731";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4-Flash-Vision-Exp": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4-Flash-Vision-Exp";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4-Pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4-Pro";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4-Pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4-Pro-0813";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash";
			provider: "huggingface";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash-1017";
			provider: "huggingface";
		};
		"google/gemma-3-12b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-3-12b-it";
			provider: "huggingface";
		};
		"google/gemma-3-27b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-3-27b-it";
			provider: "huggingface";
		};
		"google/gemma-4-26B-A4B-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-26B-A4B-it";
			provider: "huggingface";
		};
		"google/gemma-4-31B-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-31B-it";
			provider: "huggingface";
		};
		"ibm-granite/granite-4.2-8b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "ibm-granite/granite-4.2-8b";
			provider: "huggingface";
		};
		"inclusionAI/Ling-3.0-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionAI/Ling-3.0-flash";
			provider: "huggingface";
		};
		"inclusionAI/Ling-3.0-flash-VL": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionAI/Ling-3.0-flash-VL";
			provider: "huggingface";
		};
		"inclusionAI/LingSante-3.1-air-VL": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionAI/LingSante-3.1-air-VL";
			provider: "huggingface";
		};
		"meta-llama/Llama-3.1-70B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/Llama-3.1-70B-Instruct";
			provider: "huggingface";
		};
		"meta-llama/Llama-3.1-8B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/Llama-3.1-8B-Instruct";
			provider: "huggingface";
		};
		"meta-llama/Llama-3.3-70B-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/Llama-3.3-70B-Instruct";
			provider: "huggingface";
		};
		"meta-llama/Llama-4-Maverick-17B-128E-Instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/Llama-4-Maverick-17B-128E-Instruct";
			provider: "huggingface";
		};
		"meta-models/Muse-Glimmer-30B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-models/Muse-Glimmer-30B";
			provider: "huggingface";
		};
		"meta-models/Muse-Spark-Open-816B-A42B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-models/Muse-Spark-Open-816B-A42B";
			provider: "huggingface";
		};
		"mistralai/Mistral-Large-4-1T-A52B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/Mistral-Large-4-1T-A52B";
			provider: "huggingface";
		};
		"moonshotai/Kimi-K2.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K2.5";
			provider: "huggingface";
		};
		"moonshotai/Kimi-K2.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K2.6";
			provider: "huggingface";
		};
		"moonshotai/Kimi-K2.7-Code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K2.7-Code";
			provider: "huggingface";
		};
		"moonshotai/Kimi-K3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K3";
			provider: "huggingface";
		};
		"moonshotai/Kimi-K3.1-Pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K3.1-Pro";
			provider: "huggingface";
		};
		"nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16";
			provider: "huggingface";
		};
		"nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-FP8";
			provider: "huggingface";
		};
		"nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16";
			provider: "huggingface";
		};
		"nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-BF16";
			provider: "huggingface";
		};
		"nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-BF16";
			provider: "huggingface";
		};
		"openai/gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-120b";
			provider: "huggingface";
		};
		"openai/gpt-oss-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-20b";
			provider: "huggingface";
		};
		"openai/gpt-oss-safeguard-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-safeguard-20b";
			provider: "huggingface";
		};
		"reflection/Beam-1.0-501B-A23B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "reflection/Beam-1.0-501B-A23B";
			provider: "huggingface";
		};
		"tencent/Hy4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tencent/Hy4";
			provider: "huggingface";
		};
		"tencent/Hy4-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tencent/Hy4-flash";
			provider: "huggingface";
		};
		"thinkingmachines/Inkling": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/Inkling";
			provider: "huggingface";
		};
		"thinkingmachines/Inkling-2-Mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/Inkling-2-Mini";
			provider: "huggingface";
		};
		"thinkingmachines/Inkling-2-Small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/Inkling-2-Small";
			provider: "huggingface";
		};
		"thinkingmachines/Inkling-Small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/Inkling-Small";
			provider: "huggingface";
		};
		"zai-org/GLM-4.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-4.6";
			provider: "huggingface";
		};
		"zai-org/GLM-4.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-4.7";
			provider: "huggingface";
		};
		"zai-org/GLM-4.7-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-4.7-Flash";
			provider: "huggingface";
		};
		"zai-org/GLM-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5";
			provider: "huggingface";
		};
		"zai-org/GLM-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.2";
			provider: "huggingface";
		};
		"zai-org/GLM-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3";
			provider: "huggingface";
		};
		"zai-org/GLM-5.3-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3-Flash";
			provider: "huggingface";
		};
	};
	readonly "kimi-coding": {
		k3: import("./model-types.ts").Model<"openai-completions"> & {
			id: "k3";
			provider: "kimi-coding";
		};
		"k3-256k": import("./model-types.ts").Model<"openai-completions"> & {
			id: "k3-256k";
			provider: "kimi-coding";
		};
		"k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "k3.1-pro";
			provider: "kimi-coding";
		};
		"k3.1-pro-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "k3.1-pro-highspeed";
			provider: "kimi-coding";
		};
		"kimi-for-coding": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-for-coding";
			provider: "kimi-coding";
		};
		"kimi-for-coding-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-for-coding-highspeed";
			provider: "kimi-coding";
		};
	};
	readonly meta: {
		"muse-ember-1.0": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-ember-1.0";
			provider: "meta";
		};
		"muse-ember-1.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-ember-1.1";
			provider: "meta";
		};
		"muse-spark-1.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.1";
			provider: "meta";
		};
		"muse-spark-1.2": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.2";
			provider: "meta";
		};
		"muse-spark-1.2-contributor": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.2-contributor";
			provider: "meta";
		};
		"muse-spark-1.3": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.3";
			provider: "meta";
		};
		"muse-spark-1.3-contributor": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.3-contributor";
			provider: "meta";
		};
		"muse-wonder-1.0": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-wonder-1.0";
			provider: "meta";
		};
	};
	readonly minimax: {
		"MiniMax-M2.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M2.7";
			provider: "minimax";
		};
		"MiniMax-M2.7-highspeed": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M2.7-highspeed";
			provider: "minimax";
		};
		"MiniMax-M3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M3";
			provider: "minimax";
		};
		"MiniMax-M3.1-Flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M3.1-Flash";
			provider: "minimax";
		};
		"MiniMax-M4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M4";
			provider: "minimax";
		};
	};
	readonly "minimax-cn": {
		"MiniMax-M2.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M2.7";
			provider: "minimax-cn";
		};
		"MiniMax-M2.7-highspeed": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M2.7-highspeed";
			provider: "minimax-cn";
		};
		"MiniMax-M3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M3";
			provider: "minimax-cn";
		};
		"MiniMax-M3.1-Flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M3.1-Flash";
			provider: "minimax-cn";
		};
		"MiniMax-M4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "MiniMax-M4";
			provider: "minimax-cn";
		};
	};
	readonly mistral: {
		"codestral-2508": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "codestral-2508";
			provider: "mistral";
		};
		"codestral-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "codestral-latest";
			provider: "mistral";
		};
		"deepseek-v4-1-flash-1017": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "deepseek-v4-1-flash-1017";
			provider: "mistral";
		};
		"magistral-medium-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "magistral-medium-latest";
			provider: "mistral";
		};
		"ministral-14b-2512": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "ministral-14b-2512";
			provider: "mistral";
		};
		"ministral-14b-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "ministral-14b-latest";
			provider: "mistral";
		};
		"ministral-3b-2512": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "ministral-3b-2512";
			provider: "mistral";
		};
		"ministral-3b-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "ministral-3b-latest";
			provider: "mistral";
		};
		"ministral-8b-2512": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "ministral-8b-2512";
			provider: "mistral";
		};
		"ministral-8b-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "ministral-8b-latest";
			provider: "mistral";
		};
		"mistral-large-2512": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-large-2512";
			provider: "mistral";
		};
		"mistral-large-4": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-large-4";
			provider: "mistral";
		};
		"mistral-large-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-large-latest";
			provider: "mistral";
		};
		"mistral-medium-2604": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-medium-2604";
			provider: "mistral";
		};
		"mistral-medium-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-medium-latest";
			provider: "mistral";
		};
		"mistral-small-2603": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-small-2603";
			provider: "mistral";
		};
		"mistral-small-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "mistral-small-latest";
			provider: "mistral";
		};
		"voxtral-small-2507": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "voxtral-small-2507";
			provider: "mistral";
		};
		"voxtral-small-latest": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "voxtral-small-latest";
			provider: "mistral";
		};
		"zai-glm-5-3": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "zai-glm-5-3";
			provider: "mistral";
		};
		"zai-glm-5-3-flash": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "zai-glm-5-3-flash";
			provider: "mistral";
		};
		"zai-glm-5-4": import("./model-types.ts").Model<"mistral-conversations"> & {
			id: "zai-glm-5-4";
			provider: "mistral";
		};
	};
	readonly moonshotai: {
		"kimi-k2.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.6";
			provider: "moonshotai";
		};
		"kimi-k2.7-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.7-code";
			provider: "moonshotai";
		};
		"kimi-k2.7-code-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.7-code-highspeed";
			provider: "moonshotai";
		};
		"kimi-k3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3";
			provider: "moonshotai";
		};
		"kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro";
			provider: "moonshotai";
		};
		"kimi-k3.1-pro-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro-highspeed";
			provider: "moonshotai";
		};
		"kimi-k3.2-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.2-flash";
			provider: "moonshotai";
		};
	};
	readonly "moonshotai-cn": {
		"kimi-k2.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.6";
			provider: "moonshotai-cn";
		};
		"kimi-k2.7-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.7-code";
			provider: "moonshotai-cn";
		};
		"kimi-k2.7-code-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.7-code-highspeed";
			provider: "moonshotai-cn";
		};
		"kimi-k3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3";
			provider: "moonshotai-cn";
		};
		"kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro";
			provider: "moonshotai-cn";
		};
		"kimi-k3.1-pro-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro-highspeed";
			provider: "moonshotai-cn";
		};
		"kimi-k3.2-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.2-flash";
			provider: "moonshotai-cn";
		};
	};
	readonly nvidia: {
		"minimaxai/minimax-m3.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimaxai/minimax-m3.1-flash";
			provider: "nvidia";
		};
		"mistralai/mistral-large-4-1t-a52b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-large-4-1t-a52b";
			provider: "nvidia";
		};
		"moonshotai/kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k3.1-pro";
			provider: "nvidia";
		};
		"nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
			provider: "nvidia";
		};
		"nvidia/nemotron-3-ultra-550b-a55b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-ultra-550b-a55b";
			provider: "nvidia";
		};
		"nvidia/nemotron-3.5-bolt-e4b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-bolt-e4b";
			provider: "nvidia";
		};
		"nvidia/nemotron-3.5-lightning-30b-a3b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-lightning-30b-a3b";
			provider: "nvidia";
		};
		"nvidia/nemotron-3.5-super-vl-120b-a12b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-super-vl-120b-a12b";
			provider: "nvidia";
		};
		"poolside/laguna-xs-2.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "poolside/laguna-xs-2.1";
			provider: "nvidia";
		};
		"stepfun-ai/step-5-preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "stepfun-ai/step-5-preview";
			provider: "nvidia";
		};
		"thinkingmachines/inkling-2-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-2-mini";
			provider: "nvidia";
		};
		"thinkingmachines/inkling-2-small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-2-small";
			provider: "nvidia";
		};
		"z-ai/glm-5.3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-flash";
			provider: "nvidia";
		};
	};
	readonly openai: {
		"chat-latest": import("./model-types.ts").Model<"openai-responses"> & {
			id: "chat-latest";
			provider: "openai";
		};
		"gpt-4.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4.1";
			provider: "openai";
		};
		"gpt-4.1-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4.1-mini";
			provider: "openai";
		};
		"gpt-4o": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4o";
			provider: "openai";
		};
		"gpt-4o-2024-08-06": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4o-2024-08-06";
			provider: "openai";
		};
		"gpt-4o-2024-11-20": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4o-2024-11-20";
			provider: "openai";
		};
		"gpt-4o-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-4o-mini";
			provider: "openai";
		};
		"gpt-5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5";
			provider: "openai";
		};
		"gpt-5-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-mini";
			provider: "openai";
		};
		"gpt-5-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-nano";
			provider: "openai";
		};
		"gpt-5-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-pro";
			provider: "openai";
		};
		"gpt-5.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.1";
			provider: "openai";
		};
		"gpt-5.2": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.2";
			provider: "openai";
		};
		"gpt-5.2-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.2-pro";
			provider: "openai";
		};
		"gpt-5.3-codex": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.3-codex";
			provider: "openai";
		};
		"gpt-5.4": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4";
			provider: "openai";
		};
		"gpt-5.4-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-mini";
			provider: "openai";
		};
		"gpt-5.4-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-nano";
			provider: "openai";
		};
		"gpt-5.4-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-pro";
			provider: "openai";
		};
		"gpt-5.5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.5";
			provider: "openai";
		};
		"gpt-5.5-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.5-pro";
			provider: "openai";
		};
		"gpt-5.6-cyber": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-cyber";
			provider: "openai";
		};
		"gpt-5.6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-luna";
			provider: "openai";
		};
		"gpt-5.6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-sol";
			provider: "openai";
		};
		"gpt-5.6-terra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-terra";
			provider: "openai";
		};
		"gpt-6-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-astra";
			provider: "openai";
		};
		"gpt-6-astra-healthcare": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-astra-healthcare";
			provider: "openai";
		};
		"gpt-6-cyber": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-cyber";
			provider: "openai";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-luna";
			provider: "openai";
		};
		"gpt-6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-sol";
			provider: "openai";
		};
		"gpt-6.1-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-sol";
			provider: "openai";
		};
		"gpt-6.1-sol-healthcare": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-sol-healthcare";
			provider: "openai";
		};
		"gpt-6.1-terra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-terra";
			provider: "openai";
		};
		"gpt-6.2-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-astra";
			provider: "openai";
		};
		"gpt-6.2-astra-healthcare": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-astra-healthcare";
			provider: "openai";
		};
		"gpt-6.2-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-sol";
			provider: "openai";
		};
		"gpt-6.2-sol-healthcare": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-sol-healthcare";
			provider: "openai";
		};
		"gpt-6.3-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.3-astra";
			provider: "openai";
		};
		"gpt-daybreak-blue-latest": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-daybreak-blue-latest";
			provider: "openai";
		};
		"gpt-daybreak-red-latest": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-daybreak-red-latest";
			provider: "openai";
		};
		o3: import("./model-types.ts").Model<"openai-responses"> & {
			id: "o3";
			provider: "openai";
		};
		"o3-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "o3-pro";
			provider: "openai";
		};
	};
	readonly "openai-codex": {
		"gpt-5.6-luna": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-5.6-luna";
			provider: "openai-codex";
		};
		"gpt-5.6-sol": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-5.6-sol";
			provider: "openai-codex";
		};
		"gpt-5.6-terra": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-5.6-terra";
			provider: "openai-codex";
		};
		"gpt-6-astra": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6-astra";
			provider: "openai-codex";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6-luna";
			provider: "openai-codex";
		};
		"gpt-6-sol": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6-sol";
			provider: "openai-codex";
		};
		"gpt-6.1-sol": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6.1-sol";
			provider: "openai-codex";
		};
		"gpt-6.1-terra": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6.1-terra";
			provider: "openai-codex";
		};
		"gpt-6.2-astra": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6.2-astra";
			provider: "openai-codex";
		};
		"gpt-6.2-sol": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6.2-sol";
			provider: "openai-codex";
		};
		"gpt-6.3-astra": import("./model-types.ts").Model<"openai-codex-responses"> & {
			id: "gpt-6.3-astra";
			provider: "openai-codex";
		};
	};
	readonly opencode: {
		"amazon-ergo-1.0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon-ergo-1.0";
			provider: "opencode";
		};
		"big-pickle": import("./model-types.ts").Model<"openai-completions"> & {
			id: "big-pickle";
			provider: "opencode";
		};
		"claude-fable-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5";
			provider: "opencode";
		};
		"claude-fable-5-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5-1";
			provider: "opencode";
		};
		"claude-fable-5-2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-fable-5-2";
			provider: "opencode";
		};
		"claude-haiku-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-4-5";
			provider: "opencode";
		};
		"claude-haiku-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-5-5";
			provider: "opencode";
		};
		"claude-opus-4-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-5";
			provider: "opencode";
		};
		"claude-opus-4-6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-6";
			provider: "opencode";
		};
		"claude-opus-4-7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-7";
			provider: "opencode";
		};
		"claude-opus-4-8": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-4-8";
			provider: "opencode";
		};
		"claude-opus-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5";
			provider: "opencode";
		};
		"claude-opus-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-opus-5-5";
			provider: "opencode";
		};
		"claude-sonnet-4-6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-4-6";
			provider: "opencode";
		};
		"claude-sonnet-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5";
			provider: "opencode";
		};
		"claude-sonnet-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-sonnet-5-5";
			provider: "opencode";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "opencode";
		};
		"deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash";
			provider: "opencode";
		};
		"deepseek-v4.1-flash-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash-free";
			provider: "opencode";
		};
		"deepseek-v4.1-flash-ultra-fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash-ultra-fast";
			provider: "opencode";
		};
		"flint-v1.1-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "flint-v1.1-free";
			provider: "opencode";
		};
		"gemini-3.5-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.5-flash";
			provider: "opencode";
		};
		"gemini-3.5-flash-lite": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.5-flash-lite";
			provider: "opencode";
		};
		"gemini-3.6-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.6-flash";
			provider: "opencode";
		};
		"gemini-3.7-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.7-flash";
			provider: "opencode";
		};
		"gemini-3.8-flash": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-3.8-flash";
			provider: "opencode";
		};
		"gemini-4-argon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-argon";
			provider: "opencode";
		};
		"gemini-4-carbon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-carbon";
			provider: "opencode";
		};
		"gemini-4-hydrogen": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-hydrogen";
			provider: "opencode";
		};
		"gemini-4-neon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-neon";
			provider: "opencode";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "opencode";
		};
		"glm-5.3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3-flash";
			provider: "opencode";
		};
		"gpt-5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5";
			provider: "opencode";
		};
		"gpt-5-codex": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-codex";
			provider: "opencode";
		};
		"gpt-5-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5-nano";
			provider: "opencode";
		};
		"gpt-5.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.1";
			provider: "opencode";
		};
		"gpt-5.1-codex": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.1-codex";
			provider: "opencode";
		};
		"gpt-5.1-codex-max": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.1-codex-max";
			provider: "opencode";
		};
		"gpt-5.1-codex-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.1-codex-mini";
			provider: "opencode";
		};
		"gpt-5.2": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.2";
			provider: "opencode";
		};
		"gpt-5.2-codex": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.2-codex";
			provider: "opencode";
		};
		"gpt-5.3-codex": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.3-codex";
			provider: "opencode";
		};
		"gpt-5.4": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4";
			provider: "opencode";
		};
		"gpt-5.4-mini": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-mini";
			provider: "opencode";
		};
		"gpt-5.4-nano": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-nano";
			provider: "opencode";
		};
		"gpt-5.4-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.4-pro";
			provider: "opencode";
		};
		"gpt-5.5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.5";
			provider: "opencode";
		};
		"gpt-5.5-pro": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.5-pro";
			provider: "opencode";
		};
		"gpt-5.6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-luna";
			provider: "opencode";
		};
		"gpt-5.6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-sol";
			provider: "opencode";
		};
		"gpt-5.6-terra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-terra";
			provider: "opencode";
		};
		"gpt-6-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-astra";
			provider: "opencode";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-luna";
			provider: "opencode";
		};
		"gpt-6-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-sol";
			provider: "opencode";
		};
		"gpt-6.1-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.1-sol";
			provider: "opencode";
		};
		"gpt-6.2-astra": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-astra";
			provider: "opencode";
		};
		"gpt-6.2-sol": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6.2-sol";
			provider: "opencode";
		};
		"grok-4.5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.5";
			provider: "opencode";
		};
		"grok-4.6": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.6";
			provider: "opencode";
		};
		"grok-4.7": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.7";
			provider: "opencode";
		};
		"grok-build-0.1": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-build-0.1";
			provider: "opencode";
		};
		"hy4-flash-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "hy4-flash-free";
			provider: "opencode";
		};
		"iceman-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "iceman-free";
			provider: "opencode";
		};
		"kimi-k3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3";
			provider: "opencode";
		};
		"kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro";
			provider: "opencode";
		};
		"mimo-v2.6-flash-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-flash-free";
			provider: "opencode";
		};
		"minimax-m2.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax-m2.5";
			provider: "opencode";
		};
		"minimax-m2.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax-m2.7";
			provider: "opencode";
		};
		"minimax-m3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax-m3";
			provider: "opencode";
		};
		"mistral-large-4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistral-large-4";
			provider: "opencode";
		};
		"muse-ember-1.0": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-ember-1.0";
			provider: "opencode";
		};
		"muse-ember-1.1-free": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-ember-1.1-free";
			provider: "opencode";
		};
		"muse-spark-1.2": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.2";
			provider: "opencode";
		};
		"muse-spark-1.3": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.3";
			provider: "opencode";
		};
		"muse-wonder-1.0": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-wonder-1.0";
			provider: "opencode";
		};
		"nemotron-3.5-lightning-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nemotron-3.5-lightning-free";
			provider: "opencode";
		};
		"nemotron-3.5-super-vl-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nemotron-3.5-super-vl-free";
			provider: "opencode";
		};
		"qwen3.5-plus": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen3.5-plus";
			provider: "opencode";
		};
		"qwen3.6-plus": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen3.6-plus";
			provider: "opencode";
		};
		"qwen3.8-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen3.8-flash";
			provider: "opencode";
		};
		"qwen3.8-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-max";
			provider: "opencode";
		};
		"qwen3.8-omni-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-omni-flash";
			provider: "opencode";
		};
		"seaglass-alpha-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "seaglass-alpha-free";
			provider: "opencode";
		};
		"subq-savant-1.4-free": import("./model-types.ts").Model<"openai-responses"> & {
			id: "subq-savant-1.4-free";
			provider: "opencode";
		};
		"tidepool-alpha-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tidepool-alpha-free";
			provider: "opencode";
		};
	};
	readonly "opencode-go": {
		"beam-contributor": import("./model-types.ts").Model<"openai-completions"> & {
			id: "beam-contributor";
			provider: "opencode-go";
		};
		"claude-haiku-5-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "claude-haiku-5-5";
			provider: "opencode-go";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "opencode-go";
		};
		"deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash";
			provider: "opencode-go";
		};
		"gemini-4-argon": import("./model-types.ts").Model<"google-generative-ai"> & {
			id: "gemini-4-argon";
			provider: "opencode-go";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "opencode-go";
		};
		"glm-5.3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3-flash";
			provider: "opencode-go";
		};
		"glm-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.4";
			provider: "opencode-go";
		};
		"gpt-5.6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-5.6-luna";
			provider: "opencode-go";
		};
		"gpt-6-luna": import("./model-types.ts").Model<"openai-responses"> & {
			id: "gpt-6-luna";
			provider: "opencode-go";
		};
		"grok-4.7": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.7";
			provider: "opencode-go";
		};
		hy4: import("./model-types.ts").Model<"openai-completions"> & {
			id: "hy4";
			provider: "opencode-go";
		};
		"hy4-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "hy4-flash";
			provider: "opencode-go";
		};
		"iceman-contributor-free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "iceman-contributor-free";
			provider: "opencode-go";
		};
		"kimi-k3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3";
			provider: "opencode-go";
		};
		"kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro";
			provider: "opencode-go";
		};
		"longcat-2.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "longcat-2.5";
			provider: "opencode-go";
		};
		"mimo-v2.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-flash";
			provider: "opencode-go";
		};
		"mimo-v2.6-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro";
			provider: "opencode-go";
		};
		"minimax-m3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax-m3";
			provider: "opencode-go";
		};
		"minimax-m3.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax-m3.1-flash";
			provider: "opencode-go";
		};
		"minimax-m4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax-m4";
			provider: "opencode-go";
		};
		"muse-ember-1.1-free": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-ember-1.1-free";
			provider: "opencode-go";
		};
		"muse-spark-1.2-contributor": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.2-contributor";
			provider: "opencode-go";
		};
		"muse-spark-1.3-contributor": import("./model-types.ts").Model<"openai-responses"> & {
			id: "muse-spark-1.3-contributor";
			provider: "opencode-go";
		};
		"qwen3.7-plus": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen3.7-plus";
			provider: "opencode-go";
		};
		"qwen3.8-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen3.8-flash";
			provider: "opencode-go";
		};
		"qwen3.8-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen3.8-max";
			provider: "opencode-go";
		};
		"qwen4-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "qwen4-max";
			provider: "opencode-go";
		};
		"step-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "step-5";
			provider: "opencode-go";
		};
		"subq-savant-1.4-free": import("./model-types.ts").Model<"openai-responses"> & {
			id: "subq-savant-1.4-free";
			provider: "opencode-go";
		};
	};
	readonly openrouter: {
		"aion-labs/aion-2.0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "aion-labs/aion-2.0";
			provider: "openrouter";
		};
		"aion-labs/aion-3.0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "aion-labs/aion-3.0";
			provider: "openrouter";
		};
		"aion-labs/aion-3.0-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "aion-labs/aion-3.0-mini";
			provider: "openrouter";
		};
		"aion-labs/aion-3.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "aion-labs/aion-3.5";
			provider: "openrouter";
		};
		"aion-labs/aion-3.5-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "aion-labs/aion-3.5-mini";
			provider: "openrouter";
		};
		"amazon/ergo-1.0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon/ergo-1.0";
			provider: "openrouter";
		};
		"amazon/ergo-1.0:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon/ergo-1.0:tee";
			provider: "openrouter";
		};
		"amazon/nova-2-lite-v1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon/nova-2-lite-v1";
			provider: "openrouter";
		};
		"amazon/nova-lite-v1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon/nova-lite-v1";
			provider: "openrouter";
		};
		"amazon/nova-micro-v1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon/nova-micro-v1";
			provider: "openrouter";
		};
		"amazon/nova-pro-v1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "amazon/nova-pro-v1";
			provider: "openrouter";
		};
		"anthropic/claude-fable-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5";
			provider: "openrouter";
		};
		"anthropic/claude-fable-5.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.1";
			provider: "openrouter";
		};
		"anthropic/claude-fable-5.1:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-fable-5.1:batch";
			provider: "openrouter";
		};
		"anthropic/claude-fable-5.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.2";
			provider: "openrouter";
		};
		"anthropic/claude-fable-5.2:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-fable-5.2:batch";
			provider: "openrouter";
		};
		"anthropic/claude-fable-5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-fable-5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-haiku-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-haiku-4.5";
			provider: "openrouter";
		};
		"anthropic/claude-haiku-4.5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-haiku-4.5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-haiku-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-haiku-5.5";
			provider: "openrouter";
		};
		"anthropic/claude-haiku-5.5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-haiku-5.5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-mythos-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-mythos-5";
			provider: "openrouter";
		};
		"anthropic/claude-mythos-5.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-mythos-5.1";
			provider: "openrouter";
		};
		"anthropic/claude-mythos-5.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-mythos-5.2";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.1";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.1:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-4.1:batch";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.5";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-4.5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.6";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.6:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-4.6:batch";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.7";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.7:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-4.7:batch";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.8": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.8";
			provider: "openrouter";
		};
		"anthropic/claude-opus-4.8:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-4.8:batch";
			provider: "openrouter";
		};
		"anthropic/claude-opus-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5";
			provider: "openrouter";
		};
		"anthropic/claude-opus-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5.5";
			provider: "openrouter";
		};
		"anthropic/claude-opus-5.5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-5.5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-opus-5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-opus-5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-4.5";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-4.6";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-4.6:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-sonnet-4.6:batch";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-5";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-5.5";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-5.5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-sonnet-5.5:batch";
			provider: "openrouter";
		};
		"anthropic/claude-sonnet-5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "anthropic/claude-sonnet-5:batch";
			provider: "openrouter";
		};
		auto: import("./model-types.ts").Model<"openai-completions"> & {
			id: "auto";
			provider: "openrouter";
		};
		"baidu/ernie-5.5-flash-preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "baidu/ernie-5.5-flash-preview";
			provider: "openrouter";
		};
		"baidu/ernie-light-dt-1.0-intl": import("./model-types.ts").Model<"openai-completions"> & {
			id: "baidu/ernie-light-dt-1.0-intl";
			provider: "openrouter";
		};
		"bytedance-seed/seed-2-1-turbo": import("./model-types.ts").Model<"openai-completions"> & {
			id: "bytedance-seed/seed-2-1-turbo";
			provider: "openrouter";
		};
		"bytedance-seed/seed-2.0-lite": import("./model-types.ts").Model<"openai-completions"> & {
			id: "bytedance-seed/seed-2.0-lite";
			provider: "openrouter";
		};
		"bytedance-seed/seed-2.0-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "bytedance-seed/seed-2.0-mini";
			provider: "openrouter";
		};
		"cohere/command-a": import("./model-types.ts").Model<"openai-completions"> & {
			id: "cohere/command-a";
			provider: "openrouter";
		};
		"cohere/command-a-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "cohere/command-a-plus";
			provider: "openrouter";
		};
		"cohere/command-r-08-2024": import("./model-types.ts").Model<"openai-completions"> & {
			id: "cohere/command-r-08-2024";
			provider: "openrouter";
		};
		"cohere/command-r-plus-08-2024": import("./model-types.ts").Model<"openai-completions"> & {
			id: "cohere/command-r-plus-08-2024";
			provider: "openrouter";
		};
		"cohere/command-r7b-12-2024": import("./model-types.ts").Model<"openai-completions"> & {
			id: "cohere/command-r7b-12-2024";
			provider: "openrouter";
		};
		"deepseek/deepseek-chat": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-chat";
			provider: "openrouter";
		};
		"deepseek/deepseek-chat-v3-0324": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-chat-v3-0324";
			provider: "openrouter";
		};
		"deepseek/deepseek-chat-v3.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-chat-v3.1";
			provider: "openrouter";
		};
		"deepseek/deepseek-r1-0528": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-r1-0528";
			provider: "openrouter";
		};
		"deepseek/deepseek-v3.1-terminus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v3.1-terminus";
			provider: "openrouter";
		};
		"deepseek/deepseek-v3.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v3.2";
			provider: "openrouter";
		};
		"deepseek/deepseek-v3.2-exp": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v3.2-exp";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4-flash";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4-flash-0731": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4-flash-0731";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4-flash-0731:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4-flash-0731:batch";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4-flash-vision-exp": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4-flash-vision-exp";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4-pro";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4-pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4-pro-0813";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4.1-flash";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4.1-flash-1017";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4.1-flash-1017:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4.1-flash-1017:batch";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4.1-flash-1017:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4.1-flash-1017:tee";
			provider: "openrouter";
		};
		"deepseek/deepseek-v4.1-flash:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek/deepseek-v4.1-flash:batch";
			provider: "openrouter";
		};
		"elorian/glimpse": import("./model-types.ts").Model<"openai-completions"> & {
			id: "elorian/glimpse";
			provider: "openrouter";
		};
		"fireworks/ember-1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "fireworks/ember-1";
			provider: "openrouter";
		};
		"google/gemini-2.5-flash-lite": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-2.5-flash-lite";
			provider: "openrouter";
		};
		"google/gemini-2.5-pro-preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-2.5-pro-preview";
			provider: "openrouter";
		};
		"google/gemini-3-flash-preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3-flash-preview";
			provider: "openrouter";
		};
		"google/gemini-3-flash-preview:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3-flash-preview:batch";
			provider: "openrouter";
		};
		"google/gemini-3-pro-image": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3-pro-image";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-lite": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.1-flash-lite";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-lite-preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.1-flash-lite-preview";
			provider: "openrouter";
		};
		"google/gemini-3.1-flash-lite:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.1-flash-lite:batch";
			provider: "openrouter";
		};
		"google/gemini-3.1-pro-preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.1-pro-preview";
			provider: "openrouter";
		};
		"google/gemini-3.1-pro-preview-customtools": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.1-pro-preview-customtools";
			provider: "openrouter";
		};
		"google/gemini-3.1-pro-preview:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.1-pro-preview:batch";
			provider: "openrouter";
		};
		"google/gemini-3.5-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.5-flash";
			provider: "openrouter";
		};
		"google/gemini-3.5-flash-lite": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.5-flash-lite";
			provider: "openrouter";
		};
		"google/gemini-3.5-flash-lite:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.5-flash-lite:batch";
			provider: "openrouter";
		};
		"google/gemini-3.5-flash:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.5-flash:batch";
			provider: "openrouter";
		};
		"google/gemini-3.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.6-flash";
			provider: "openrouter";
		};
		"google/gemini-3.6-flash:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.6-flash:batch";
			provider: "openrouter";
		};
		"google/gemini-3.7-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.7-flash";
			provider: "openrouter";
		};
		"google/gemini-3.7-flash:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.7-flash:batch";
			provider: "openrouter";
		};
		"google/gemini-3.8-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.8-flash";
			provider: "openrouter";
		};
		"google/gemini-3.8-flash:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-3.8-flash:batch";
			provider: "openrouter";
		};
		"google/gemini-4-argon": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-argon";
			provider: "openrouter";
		};
		"google/gemini-4-argon:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-argon:batch";
			provider: "openrouter";
		};
		"google/gemini-4-carbon": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-carbon";
			provider: "openrouter";
		};
		"google/gemini-4-carbon:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-carbon:batch";
			provider: "openrouter";
		};
		"google/gemini-4-hydrogen": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-hydrogen";
			provider: "openrouter";
		};
		"google/gemini-4-hydrogen:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-hydrogen:batch";
			provider: "openrouter";
		};
		"google/gemini-4-neon": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-neon";
			provider: "openrouter";
		};
		"google/gemini-4-neon:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-4-neon:batch";
			provider: "openrouter";
		};
		"google/gemini-nano-banana-2.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-nano-banana-2.1";
			provider: "openrouter";
		};
		"google/gemini-nano-banana-2.1:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-nano-banana-2.1:batch";
			provider: "openrouter";
		};
		"google/gemini-nano-banana-3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemini-nano-banana-3";
			provider: "openrouter";
		};
		"google/gemma-3-12b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-3-12b-it";
			provider: "openrouter";
		};
		"google/gemma-3-27b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-3-27b-it";
			provider: "openrouter";
		};
		"google/gemma-4-26b-a4b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-26b-a4b-it";
			provider: "openrouter";
		};
		"google/gemma-4-26b-a4b-it:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-26b-a4b-it:free";
			provider: "openrouter";
		};
		"google/gemma-4-26b-a4b-it:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-26b-a4b-it:tee";
			provider: "openrouter";
		};
		"google/gemma-4-31b-it": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-31b-it";
			provider: "openrouter";
		};
		"google/gemma-4-31b-it:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-31b-it:free";
			provider: "openrouter";
		};
		"google/gemma-4-31b-it:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "google/gemma-4-31b-it:tee";
			provider: "openrouter";
		};
		"ibm-granite/granite-4.2-8b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "ibm-granite/granite-4.2-8b";
			provider: "openrouter";
		};
		"inclusionai/ling-3.0-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionai/ling-3.0-flash";
			provider: "openrouter";
		};
		"inclusionai/ling-3.0-flash-vl": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionai/ling-3.0-flash-vl";
			provider: "openrouter";
		};
		"inclusionai/ling-3.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionai/ling-3.1-flash";
			provider: "openrouter";
		};
		"inclusionai/ling-3.2-air": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionai/ling-3.2-air";
			provider: "openrouter";
		};
		"inclusionai/ling-3.2-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionai/ling-3.2-flash";
			provider: "openrouter";
		};
		"inclusionai/lingsante-3.1-air-vl": import("./model-types.ts").Model<"openai-completions"> & {
			id: "inclusionai/lingsante-3.1-air-vl";
			provider: "openrouter";
		};
		"kt/midm-k-3.0-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kt/midm-k-3.0-pro";
			provider: "openrouter";
		};
		"liquid/lfm-2.5-24b-a2b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "liquid/lfm-2.5-24b-a2b";
			provider: "openrouter";
		};
		"liquid/lfm-3-1.7b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "liquid/lfm-3-1.7b";
			provider: "openrouter";
		};
		"liquid/lfm-3-1.7b:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "liquid/lfm-3-1.7b:free";
			provider: "openrouter";
		};
		"meta-llama/llama-3.1-70b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/llama-3.1-70b-instruct";
			provider: "openrouter";
		};
		"meta-llama/llama-3.1-8b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/llama-3.1-8b-instruct";
			provider: "openrouter";
		};
		"meta-llama/llama-3.3-70b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/llama-3.3-70b-instruct";
			provider: "openrouter";
		};
		"meta-llama/llama-4-maverick": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/llama-4-maverick";
			provider: "openrouter";
		};
		"meta-llama/llama-4-scout": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-llama/llama-4-scout";
			provider: "openrouter";
		};
		"meta/muse-ember": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-ember";
			provider: "openrouter";
		};
		"meta/muse-ember-1.1:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-ember-1.1:free";
			provider: "openrouter";
		};
		"meta/muse-glimmer-30b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-glimmer-30b";
			provider: "openrouter";
		};
		"meta/muse-glimmer-30b:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-glimmer-30b:batch";
			provider: "openrouter";
		};
		"meta/muse-spark-1.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-spark-1.1";
			provider: "openrouter";
		};
		"meta/muse-spark-1.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-spark-1.2";
			provider: "openrouter";
		};
		"meta/muse-spark-1.2-contributor": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-spark-1.2-contributor";
			provider: "openrouter";
		};
		"meta/muse-spark-1.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-spark-1.3";
			provider: "openrouter";
		};
		"meta/muse-spark-1.3-contributor": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-spark-1.3-contributor";
			provider: "openrouter";
		};
		"meta/muse-spark-open": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-spark-open";
			provider: "openrouter";
		};
		"meta/muse-wonder": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta/muse-wonder";
			provider: "openrouter";
		};
		"minimax/minimax-m2.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax/minimax-m2.5";
			provider: "openrouter";
		};
		"minimax/minimax-m2.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax/minimax-m2.7";
			provider: "openrouter";
		};
		"minimax/minimax-m3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax/minimax-m3";
			provider: "openrouter";
		};
		"minimax/minimax-m3.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax/minimax-m3.1-flash";
			provider: "openrouter";
		};
		"minimax/minimax-m3:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax/minimax-m3:batch";
			provider: "openrouter";
		};
		"minimax/minimax-m4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "minimax/minimax-m4";
			provider: "openrouter";
		};
		"mistralai/codestral-2508": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/codestral-2508";
			provider: "openrouter";
		};
		"mistralai/codestral-2508:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/codestral-2508:batch";
			provider: "openrouter";
		};
		"mistralai/ministral-14b-2512": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/ministral-14b-2512";
			provider: "openrouter";
		};
		"mistralai/ministral-3b-2512": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/ministral-3b-2512";
			provider: "openrouter";
		};
		"mistralai/ministral-8b-2512": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/ministral-8b-2512";
			provider: "openrouter";
		};
		"mistralai/ministral-8b-2512:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/ministral-8b-2512:batch";
			provider: "openrouter";
		};
		"mistralai/mistral-large-2512": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-large-2512";
			provider: "openrouter";
		};
		"mistralai/mistral-large-2512:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-large-2512:batch";
			provider: "openrouter";
		};
		"mistralai/mistral-large-4-0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-large-4-0";
			provider: "openrouter";
		};
		"mistralai/mistral-medium-3-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-medium-3-5";
			provider: "openrouter";
		};
		"mistralai/mistral-medium-3-5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-medium-3-5:batch";
			provider: "openrouter";
		};
		"mistralai/mistral-nemo": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-nemo";
			provider: "openrouter";
		};
		"mistralai/mistral-small-2603": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-small-2603";
			provider: "openrouter";
		};
		"mistralai/mistral-small-2603:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-small-2603:batch";
			provider: "openrouter";
		};
		"mistralai/mistral-small-3.1-24b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-small-3.1-24b-instruct";
			provider: "openrouter";
		};
		"mistralai/mistral-small-3.2-24b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/mistral-small-3.2-24b-instruct";
			provider: "openrouter";
		};
		"mistralai/voxtral-small-24b-2507": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mistralai/voxtral-small-24b-2507";
			provider: "openrouter";
		};
		"moonshotai/kimi-k2.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k2.5";
			provider: "openrouter";
		};
		"moonshotai/kimi-k2.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k2.6";
			provider: "openrouter";
		};
		"moonshotai/kimi-k2.7-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k2.7-code";
			provider: "openrouter";
		};
		"moonshotai/kimi-k3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k3";
			provider: "openrouter";
		};
		"moonshotai/kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k3.1-pro";
			provider: "openrouter";
		};
		"moonshotai/kimi-k3.1-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k3.1-pro:batch";
			provider: "openrouter";
		};
		"moonshotai/kimi-k3:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/kimi-k3:batch";
			provider: "openrouter";
		};
		"motif-technologies/motif-3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "motif-technologies/motif-3";
			provider: "openrouter";
		};
		"nvidia/nemotron-3-nano-30b-a3b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-nano-30b-a3b";
			provider: "openrouter";
		};
		"nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";
			provider: "openrouter";
		};
		"nvidia/nemotron-3-super-120b-a12b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-super-120b-a12b";
			provider: "openrouter";
		};
		"nvidia/nemotron-3-ultra-550b-a55b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-ultra-550b-a55b";
			provider: "openrouter";
		};
		"nvidia/nemotron-3-ultra-550b-a55b:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3-ultra-550b-a55b:free";
			provider: "openrouter";
		};
		"nvidia/nemotron-3.5-lightning": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-lightning";
			provider: "openrouter";
		};
		"nvidia/nemotron-3.5-lightning:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-lightning:free";
			provider: "openrouter";
		};
		"nvidia/nemotron-3.5-super-vl": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-super-vl";
			provider: "openrouter";
		};
		"nvidia/nemotron-3.5-super-vl:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/nemotron-3.5-super-vl:free";
			provider: "openrouter";
		};
		"openai/gpt-4.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4.1";
			provider: "openrouter";
		};
		"openai/gpt-4.1-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4.1-mini";
			provider: "openrouter";
		};
		"openai/gpt-4.1-mini:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4.1-mini:batch";
			provider: "openrouter";
		};
		"openai/gpt-4.1-nano": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4.1-nano";
			provider: "openrouter";
		};
		"openai/gpt-4.1:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4.1:batch";
			provider: "openrouter";
		};
		"openai/gpt-4o": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o";
			provider: "openrouter";
		};
		"openai/gpt-4o-2024-05-13": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o-2024-05-13";
			provider: "openrouter";
		};
		"openai/gpt-4o-2024-08-06": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o-2024-08-06";
			provider: "openrouter";
		};
		"openai/gpt-4o-2024-11-20": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o-2024-11-20";
			provider: "openrouter";
		};
		"openai/gpt-4o-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o-mini";
			provider: "openrouter";
		};
		"openai/gpt-4o-mini-2024-07-18": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o-mini-2024-07-18";
			provider: "openrouter";
		};
		"openai/gpt-4o-mini:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o-mini:batch";
			provider: "openrouter";
		};
		"openai/gpt-4o:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-4o:batch";
			provider: "openrouter";
		};
		"openai/gpt-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5";
			provider: "openrouter";
		};
		"openai/gpt-5-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5-mini";
			provider: "openrouter";
		};
		"openai/gpt-5-mini:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5-mini:batch";
			provider: "openrouter";
		};
		"openai/gpt-5-nano": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5-nano";
			provider: "openrouter";
		};
		"openai/gpt-5-nano:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5-nano:batch";
			provider: "openrouter";
		};
		"openai/gpt-5-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5-pro";
			provider: "openrouter";
		};
		"openai/gpt-5-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.1";
			provider: "openrouter";
		};
		"openai/gpt-5.1-codex": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.1-codex";
			provider: "openrouter";
		};
		"openai/gpt-5.1-codex-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.1-codex-max";
			provider: "openrouter";
		};
		"openai/gpt-5.1-codex-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.1-codex-mini";
			provider: "openrouter";
		};
		"openai/gpt-5.1:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.1:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.2";
			provider: "openrouter";
		};
		"openai/gpt-5.2-chat": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.2-chat";
			provider: "openrouter";
		};
		"openai/gpt-5.2-codex": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.2-codex";
			provider: "openrouter";
		};
		"openai/gpt-5.2-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.2-pro";
			provider: "openrouter";
		};
		"openai/gpt-5.2-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.2-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.2:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.2:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.3-codex": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.3-codex";
			provider: "openrouter";
		};
		"openai/gpt-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4";
			provider: "openrouter";
		};
		"openai/gpt-5.4-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4-mini";
			provider: "openrouter";
		};
		"openai/gpt-5.4-mini:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4-mini:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.4-nano": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4-nano";
			provider: "openrouter";
		};
		"openai/gpt-5.4-nano:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4-nano:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4-pro";
			provider: "openrouter";
		};
		"openai/gpt-5.4-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.4:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.4:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.5";
			provider: "openrouter";
		};
		"openai/gpt-5.5-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.5-pro";
			provider: "openrouter";
		};
		"openai/gpt-5.5-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.5-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.5:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.6-cyber": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-cyber";
			provider: "openrouter";
		};
		"openai/gpt-5.6-luna": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-luna";
			provider: "openrouter";
		};
		"openai/gpt-5.6-luna-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-luna-pro";
			provider: "openrouter";
		};
		"openai/gpt-5.6-luna-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-luna-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.6-luna:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-luna:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.6-sol": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-sol";
			provider: "openrouter";
		};
		"openai/gpt-5.6-sol-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-sol-pro";
			provider: "openrouter";
		};
		"openai/gpt-5.6-sol-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-sol-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.6-sol:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-sol:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.6-terra": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-terra";
			provider: "openrouter";
		};
		"openai/gpt-5.6-terra-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-terra-pro";
			provider: "openrouter";
		};
		"openai/gpt-5.6-terra-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-terra-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-5.6-terra:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5.6-terra:batch";
			provider: "openrouter";
		};
		"openai/gpt-5:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-5:batch";
			provider: "openrouter";
		};
		"openai/gpt-6-astra": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-astra";
			provider: "openrouter";
		};
		"openai/gpt-6-astra-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-astra-pro";
			provider: "openrouter";
		};
		"openai/gpt-6-astra-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-astra-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6-astra:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-astra:batch";
			provider: "openrouter";
		};
		"openai/gpt-6-luna": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-luna";
			provider: "openrouter";
		};
		"openai/gpt-6-luna-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-luna-pro";
			provider: "openrouter";
		};
		"openai/gpt-6-luna-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-luna-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6-luna:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-luna:batch";
			provider: "openrouter";
		};
		"openai/gpt-6-sol": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-sol";
			provider: "openrouter";
		};
		"openai/gpt-6-sol-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-sol-pro";
			provider: "openrouter";
		};
		"openai/gpt-6-sol-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-sol-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6-sol:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6-sol:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.1-sol": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-sol";
			provider: "openrouter";
		};
		"openai/gpt-6.1-sol-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-sol-pro";
			provider: "openrouter";
		};
		"openai/gpt-6.1-sol-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-sol-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.1-sol:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-sol:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.1-terra": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-terra";
			provider: "openrouter";
		};
		"openai/gpt-6.1-terra-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-terra-pro";
			provider: "openrouter";
		};
		"openai/gpt-6.1-terra-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-terra-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.1-terra:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.1-terra:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.2-astra": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-astra";
			provider: "openrouter";
		};
		"openai/gpt-6.2-astra-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-astra-pro";
			provider: "openrouter";
		};
		"openai/gpt-6.2-astra-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-astra-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.2-astra:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-astra:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.2-sol": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-sol";
			provider: "openrouter";
		};
		"openai/gpt-6.2-sol-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-sol-pro";
			provider: "openrouter";
		};
		"openai/gpt-6.2-sol-pro:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-sol-pro:batch";
			provider: "openrouter";
		};
		"openai/gpt-6.2-sol:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-6.2-sol:batch";
			provider: "openrouter";
		};
		"openai/gpt-audio": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-audio";
			provider: "openrouter";
		};
		"openai/gpt-audio-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-audio-mini";
			provider: "openrouter";
		};
		"openai/gpt-chat-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-chat-latest";
			provider: "openrouter";
		};
		"openai/gpt-oss-120b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-120b";
			provider: "openrouter";
		};
		"openai/gpt-oss-120b:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-120b:batch";
			provider: "openrouter";
		};
		"openai/gpt-oss-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-20b";
			provider: "openrouter";
		};
		"openai/gpt-oss-20b:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-20b:batch";
			provider: "openrouter";
		};
		"openai/gpt-oss-safeguard-20b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/gpt-oss-safeguard-20b";
			provider: "openrouter";
		};
		"openai/o3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/o3";
			provider: "openrouter";
		};
		"openai/o3-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/o3-pro";
			provider: "openrouter";
		};
		"openai/o3:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openai/o3:batch";
			provider: "openrouter";
		};
		"openrouter/auto": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openrouter/auto";
			provider: "openrouter";
		};
		"openrouter/auto-beta": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openrouter/auto-beta";
			provider: "openrouter";
		};
		"openrouter/auto-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openrouter/auto-code";
			provider: "openrouter";
		};
		"openrouter/free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openrouter/free";
			provider: "openrouter";
		};
		"openrouter/fusion": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openrouter/fusion";
			provider: "openrouter";
		};
		"openrouter/pareto-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "openrouter/pareto-code";
			provider: "openrouter";
		};
		"particle-ai/particle-1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "particle-ai/particle-1";
			provider: "openrouter";
		};
		"perceptron/perceptron-mk1.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "perceptron/perceptron-mk1.5";
			provider: "openrouter";
		};
		"prism-ml/ternary-bonsai-2-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "prism-ml/ternary-bonsai-2-27b";
			provider: "openrouter";
		};
		"prism-ml/ternary-bonsai-2-9b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "prism-ml/ternary-bonsai-2-9b";
			provider: "openrouter";
		};
		"qwen/qwen-2.5-72b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen-2.5-72b-instruct";
			provider: "openrouter";
		};
		"qwen/qwen-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen-plus";
			provider: "openrouter";
		};
		"qwen/qwen3-14b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-14b";
			provider: "openrouter";
		};
		"qwen/qwen3-235b-a22b-2507": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-235b-a22b-2507";
			provider: "openrouter";
		};
		"qwen/qwen3-30b-a3b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-30b-a3b";
			provider: "openrouter";
		};
		"qwen/qwen3-30b-a3b-instruct-2507": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-30b-a3b-instruct-2507";
			provider: "openrouter";
		};
		"qwen/qwen3-32b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-32b";
			provider: "openrouter";
		};
		"qwen/qwen3-coder": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-coder";
			provider: "openrouter";
		};
		"qwen/qwen3-coder-30b-a3b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-coder-30b-a3b-instruct";
			provider: "openrouter";
		};
		"qwen/qwen3-coder-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-coder-flash";
			provider: "openrouter";
		};
		"qwen/qwen3-coder-next": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-coder-next";
			provider: "openrouter";
		};
		"qwen/qwen3-next-80b-a3b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-next-80b-a3b-instruct";
			provider: "openrouter";
		};
		"qwen/qwen3-vl-235b-a22b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-vl-235b-a22b-instruct";
			provider: "openrouter";
		};
		"qwen/qwen3-vl-30b-a3b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-vl-30b-a3b-instruct";
			provider: "openrouter";
		};
		"qwen/qwen3-vl-8b-instruct": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3-vl-8b-instruct";
			provider: "openrouter";
		};
		"qwen/qwen3.5-122b-a10b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-122b-a10b";
			provider: "openrouter";
		};
		"qwen/qwen3.5-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-27b";
			provider: "openrouter";
		};
		"qwen/qwen3.5-27b:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-27b:tee";
			provider: "openrouter";
		};
		"qwen/qwen3.5-35b-a3b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-35b-a3b";
			provider: "openrouter";
		};
		"qwen/qwen3.5-397b-a17b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-397b-a17b";
			provider: "openrouter";
		};
		"qwen/qwen3.5-9b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-9b";
			provider: "openrouter";
		};
		"qwen/qwen3.5-flash-02-23": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-flash-02-23";
			provider: "openrouter";
		};
		"qwen/qwen3.5-plus-02-15": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-plus-02-15";
			provider: "openrouter";
		};
		"qwen/qwen3.5-plus-20260420": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.5-plus-20260420";
			provider: "openrouter";
		};
		"qwen/qwen3.6-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.6-27b";
			provider: "openrouter";
		};
		"qwen/qwen3.6-27b:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.6-27b:tee";
			provider: "openrouter";
		};
		"qwen/qwen3.6-35b-a3b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.6-35b-a3b";
			provider: "openrouter";
		};
		"qwen/qwen3.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.6-flash";
			provider: "openrouter";
		};
		"qwen/qwen3.6-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.6-plus";
			provider: "openrouter";
		};
		"qwen/qwen3.7-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.7-flash";
			provider: "openrouter";
		};
		"qwen/qwen3.7-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.7-max";
			provider: "openrouter";
		};
		"qwen/qwen3.7-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.7-plus";
			provider: "openrouter";
		};
		"qwen/qwen3.7-plus:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.7-plus:batch";
			provider: "openrouter";
		};
		"qwen/qwen3.8-2.4t-a95b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-2.4t-a95b";
			provider: "openrouter";
		};
		"qwen/qwen3.8-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-27b";
			provider: "openrouter";
		};
		"qwen/qwen3.8-27b:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-27b:batch";
			provider: "openrouter";
		};
		"qwen/qwen3.8-27b:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-27b:tee";
			provider: "openrouter";
		};
		"qwen/qwen3.8-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-flash";
			provider: "openrouter";
		};
		"qwen/qwen3.8-max-0902": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-max-0902";
			provider: "openrouter";
		};
		"qwen/qwen3.8-max-0902:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-max-0902:batch";
			provider: "openrouter";
		};
		"qwen/qwen3.8-max-prime": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-max-prime";
			provider: "openrouter";
		};
		"qwen/qwen3.8-omni-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen3.8-omni-flash";
			provider: "openrouter";
		};
		"qwen/qwen4-35b-a3b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen4-35b-a3b";
			provider: "openrouter";
		};
		"qwen/qwen4-35b-a3b:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen4-35b-a3b:tee";
			provider: "openrouter";
		};
		"qwen/qwen4-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen/qwen4-max";
			provider: "openrouter";
		};
		"radixark/daisyrose-27b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "radixark/daisyrose-27b";
			provider: "openrouter";
		};
		"recursive/flint-v1.1:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "recursive/flint-v1.1:free";
			provider: "openrouter";
		};
		"reflection/beam-1.0-501b-a23b": import("./model-types.ts").Model<"openai-completions"> & {
			id: "reflection/beam-1.0-501b-a23b";
			provider: "openrouter";
		};
		"rekaai/reka-edge": import("./model-types.ts").Model<"openai-completions"> & {
			id: "rekaai/reka-edge";
			provider: "openrouter";
		};
		"relace/relace-search": import("./model-types.ts").Model<"openai-completions"> & {
			id: "relace/relace-search";
			provider: "openrouter";
		};
		"sakana/fugu-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "sakana/fugu-max";
			provider: "openrouter";
		};
		"sakana/fugu-ultra": import("./model-types.ts").Model<"openai-completions"> & {
			id: "sakana/fugu-ultra";
			provider: "openrouter";
		};
		"sakana/fugu-ultra-v2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "sakana/fugu-ultra-v2";
			provider: "openrouter";
		};
		"sakana/sakana-namazu": import("./model-types.ts").Model<"openai-completions"> & {
			id: "sakana/sakana-namazu";
			provider: "openrouter";
		};
		"scaledown/toolcall:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "scaledown/toolcall:free";
			provider: "openrouter";
		};
		"stepfun/step-3.7-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "stepfun/step-3.7-flash";
			provider: "openrouter";
		};
		"stepfun/step-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "stepfun/step-5";
			provider: "openrouter";
		};
		"tencent/hy3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tencent/hy3";
			provider: "openrouter";
		};
		"tencent/hy4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tencent/hy4";
			provider: "openrouter";
		};
		"tencent/hy4-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tencent/hy4-flash";
			provider: "openrouter";
		};
		"thinkingmachines/inkling": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling";
			provider: "openrouter";
		};
		"thinkingmachines/inkling-2-mini": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-2-mini";
			provider: "openrouter";
		};
		"thinkingmachines/inkling-2-mini:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-2-mini:tee";
			provider: "openrouter";
		};
		"thinkingmachines/inkling-2-small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-2-small";
			provider: "openrouter";
		};
		"thinkingmachines/inkling-small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-small";
			provider: "openrouter";
		};
		"thinkingmachines/inkling-small:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/inkling-small:batch";
			provider: "openrouter";
		};
		"typesafe/jev-router": import("./model-types.ts").Model<"openai-completions"> & {
			id: "typesafe/jev-router";
			provider: "openrouter";
		};
		"upstage/solar-mini-4-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "upstage/solar-mini-4-5";
			provider: "openrouter";
		};
		"upstage/solar-pro-4-contributor": import("./model-types.ts").Model<"openai-completions"> & {
			id: "upstage/solar-pro-4-contributor";
			provider: "openrouter";
		};
		"upstage/solar-pro4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "upstage/solar-pro4";
			provider: "openrouter";
		};
		"x-ai/grok-4.20": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.20";
			provider: "openrouter";
		};
		"x-ai/grok-4.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.3";
			provider: "openrouter";
		};
		"x-ai/grok-4.3:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.3:batch";
			provider: "openrouter";
		};
		"x-ai/grok-4.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.5";
			provider: "openrouter";
		};
		"x-ai/grok-4.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.6";
			provider: "openrouter";
		};
		"x-ai/grok-4.6:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.6:batch";
			provider: "openrouter";
		};
		"x-ai/grok-4.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.7";
			provider: "openrouter";
		};
		"x-ai/grok-4.7:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "x-ai/grok-4.7:batch";
			provider: "openrouter";
		};
		"xiaomi/mimo-v2.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "xiaomi/mimo-v2.6-flash";
			provider: "openrouter";
		};
		"xiaomi/mimo-v2.6-flash-mopd": import("./model-types.ts").Model<"openai-completions"> & {
			id: "xiaomi/mimo-v2.6-flash-mopd";
			provider: "openrouter";
		};
		"xiaomi/mimo-v2.6-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "xiaomi/mimo-v2.6-pro";
			provider: "openrouter";
		};
		"xiaomi/mimo-v2.6-pro-ultraspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "xiaomi/mimo-v2.6-pro-ultraspeed";
			provider: "openrouter";
		};
		"z-ai/glm-4.5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.5";
			provider: "openrouter";
		};
		"z-ai/glm-4.5-air": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.5-air";
			provider: "openrouter";
		};
		"z-ai/glm-4.5v": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.5v";
			provider: "openrouter";
		};
		"z-ai/glm-4.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.6";
			provider: "openrouter";
		};
		"z-ai/glm-4.6v": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.6v";
			provider: "openrouter";
		};
		"z-ai/glm-4.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.7";
			provider: "openrouter";
		};
		"z-ai/glm-4.7-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-4.7-flash";
			provider: "openrouter";
		};
		"z-ai/glm-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5";
			provider: "openrouter";
		};
		"z-ai/glm-5-turbo": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5-turbo";
			provider: "openrouter";
		};
		"z-ai/glm-5.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.1";
			provider: "openrouter";
		};
		"z-ai/glm-5.1:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.1:tee";
			provider: "openrouter";
		};
		"z-ai/glm-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.2";
			provider: "openrouter";
		};
		"z-ai/glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3";
			provider: "openrouter";
		};
		"z-ai/glm-5.3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-flash";
			provider: "openrouter";
		};
		"z-ai/glm-5.3-flash:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-flash:batch";
			provider: "openrouter";
		};
		"z-ai/glm-5.3-flash:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-flash:tee";
			provider: "openrouter";
		};
		"z-ai/glm-5.3-flashx": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-flashx";
			provider: "openrouter";
		};
		"z-ai/glm-5.3-flashx-legal": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-flashx-legal";
			provider: "openrouter";
		};
		"z-ai/glm-5.3-prime": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3-prime";
			provider: "openrouter";
		};
		"z-ai/glm-5.3:batch": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.3:batch";
			provider: "openrouter";
		};
		"z-ai/glm-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5.4";
			provider: "openrouter";
		};
		"z-ai/glm-5v-turbo": import("./model-types.ts").Model<"openai-completions"> & {
			id: "z-ai/glm-5v-turbo";
			provider: "openrouter";
		};
		"~anthropic/claude-fable-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "~anthropic/claude-fable-latest";
			provider: "openrouter";
		};
		"~anthropic/claude-haiku-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "~anthropic/claude-haiku-latest";
			provider: "openrouter";
		};
		"~anthropic/claude-opus-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "~anthropic/claude-opus-latest";
			provider: "openrouter";
		};
		"~anthropic/claude-sonnet-latest": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "~anthropic/claude-sonnet-latest";
			provider: "openrouter";
		};
		"~deepseek/deepseek-flash-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~deepseek/deepseek-flash-latest";
			provider: "openrouter";
		};
		"~deepseek/deepseek-flash-latest:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~deepseek/deepseek-flash-latest:tee";
			provider: "openrouter";
		};
		"~deepseek/deepseek-pro-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~deepseek/deepseek-pro-latest";
			provider: "openrouter";
		};
		"~deepseek/deepseek-v4-flash-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~deepseek/deepseek-v4-flash-latest";
			provider: "openrouter";
		};
		"~google/gemini-carbon-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~google/gemini-carbon-latest";
			provider: "openrouter";
		};
		"~google/gemini-flash-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~google/gemini-flash-latest";
			provider: "openrouter";
		};
		"~google/gemini-hydrogen-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~google/gemini-hydrogen-latest";
			provider: "openrouter";
		};
		"~google/gemini-neon-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~google/gemini-neon-latest";
			provider: "openrouter";
		};
		"~google/gemini-pro-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~google/gemini-pro-latest";
			provider: "openrouter";
		};
		"~moonshotai/kimi-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~moonshotai/kimi-latest";
			provider: "openrouter";
		};
		"~moonshotai/kimi-pro-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~moonshotai/kimi-pro-latest";
			provider: "openrouter";
		};
		"~openai/gpt-astra-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~openai/gpt-astra-latest";
			provider: "openrouter";
		};
		"~openai/gpt-luna-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~openai/gpt-luna-latest";
			provider: "openrouter";
		};
		"~openai/gpt-mini-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~openai/gpt-mini-latest";
			provider: "openrouter";
		};
		"~openai/gpt-sol-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~openai/gpt-sol-latest";
			provider: "openrouter";
		};
		"~openai/gpt-terra-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~openai/gpt-terra-latest";
			provider: "openrouter";
		};
		"~recursive/flint-latest:free": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~recursive/flint-latest:free";
			provider: "openrouter";
		};
		"~x-ai/grok-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~x-ai/grok-latest";
			provider: "openrouter";
		};
		"~z-ai/glm-flash-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~z-ai/glm-flash-latest";
			provider: "openrouter";
		};
		"~z-ai/glm-flash-latest:tee": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~z-ai/glm-flash-latest:tee";
			provider: "openrouter";
		};
		"~z-ai/glm-latest": import("./model-types.ts").Model<"openai-completions"> & {
			id: "~z-ai/glm-latest";
			provider: "openrouter";
		};
	};
	readonly "qwen-token-plan": {
		"deepseek-v4-flash-0731": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-flash-0731";
			provider: "qwen-token-plan";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "qwen-token-plan";
		};
		"deepseek-v4-pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro-0813";
			provider: "qwen-token-plan";
		};
		"deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash";
			provider: "qwen-token-plan";
		};
		"deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash-1017";
			provider: "qwen-token-plan";
		};
		"glm-5.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.1";
			provider: "qwen-token-plan";
		};
		"glm-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.2";
			provider: "qwen-token-plan";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "qwen-token-plan";
		};
		"glm-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.4";
			provider: "qwen-token-plan";
		};
		"kimi-k2.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.6";
			provider: "qwen-token-plan";
		};
		"kimi-k2.7-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.7-code";
			provider: "qwen-token-plan";
		};
		"kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro";
			provider: "qwen-token-plan";
		};
		"qwen3.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.6-flash";
			provider: "qwen-token-plan";
		};
		"qwen3.6-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.6-plus";
			provider: "qwen-token-plan";
		};
		"qwen3.7-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-max";
			provider: "qwen-token-plan";
		};
		"qwen3.7-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-plus";
			provider: "qwen-token-plan";
		};
		"qwen3.8-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-flash";
			provider: "qwen-token-plan";
		};
		"qwen3.8-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-max";
			provider: "qwen-token-plan";
		};
		"qwen4-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen4-max";
			provider: "qwen-token-plan";
		};
	};
	readonly "qwen-token-plan-cn": {
		"deepseek-v4-flash-0731": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-flash-0731";
			provider: "qwen-token-plan-cn";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "qwen-token-plan-cn";
		};
		"deepseek-v4-pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro-0813";
			provider: "qwen-token-plan-cn";
		};
		"deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash";
			provider: "qwen-token-plan-cn";
		};
		"deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash-1017";
			provider: "qwen-token-plan-cn";
		};
		"glm-5.1": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.1";
			provider: "qwen-token-plan-cn";
		};
		"glm-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.2";
			provider: "qwen-token-plan-cn";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "qwen-token-plan-cn";
		};
		"glm-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.4";
			provider: "qwen-token-plan-cn";
		};
		"kimi-k2.6": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.6";
			provider: "qwen-token-plan-cn";
		};
		"kimi-k2.7-code": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k2.7-code";
			provider: "qwen-token-plan-cn";
		};
		"kimi-k3.1-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "kimi-k3.1-pro";
			provider: "qwen-token-plan-cn";
		};
		"qwen3.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.6-flash";
			provider: "qwen-token-plan-cn";
		};
		"qwen3.6-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.6-plus";
			provider: "qwen-token-plan-cn";
		};
		"qwen3.7-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-max";
			provider: "qwen-token-plan-cn";
		};
		"qwen3.7-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-plus";
			provider: "qwen-token-plan-cn";
		};
		"qwen3.8-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-flash";
			provider: "qwen-token-plan-cn";
		};
		"qwen3.8-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-max";
			provider: "qwen-token-plan-cn";
		};
		"qwen4-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen4-max";
			provider: "qwen-token-plan-cn";
		};
	};
	readonly "qwen-token-plan-individual": {
		"deepseek-v4-flash-0731": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-flash-0731";
			provider: "qwen-token-plan-individual";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "qwen-token-plan-individual";
		};
		"deepseek-v4-pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro-0813";
			provider: "qwen-token-plan-individual";
		};
		"deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash";
			provider: "qwen-token-plan-individual";
		};
		"deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash-1017";
			provider: "qwen-token-plan-individual";
		};
		"glm-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.2";
			provider: "qwen-token-plan-individual";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "qwen-token-plan-individual";
		};
		"qwen3.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.6-flash";
			provider: "qwen-token-plan-individual";
		};
		"qwen3.7-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-max";
			provider: "qwen-token-plan-individual";
		};
		"qwen3.7-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-plus";
			provider: "qwen-token-plan-individual";
		};
		"qwen3.8-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-flash";
			provider: "qwen-token-plan-individual";
		};
		"qwen3.8-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-max";
			provider: "qwen-token-plan-individual";
		};
		"qwen4-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen4-max";
			provider: "qwen-token-plan-individual";
		};
	};
	readonly "qwen-token-plan-individual-cn": {
		"deepseek-v4-flash-0731": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-flash-0731";
			provider: "qwen-token-plan-individual-cn";
		};
		"deepseek-v4-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro";
			provider: "qwen-token-plan-individual-cn";
		};
		"deepseek-v4-pro-0813": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4-pro-0813";
			provider: "qwen-token-plan-individual-cn";
		};
		"deepseek-v4.1-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash";
			provider: "qwen-token-plan-individual-cn";
		};
		"deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-v4.1-flash-1017";
			provider: "qwen-token-plan-individual-cn";
		};
		"glm-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.2";
			provider: "qwen-token-plan-individual-cn";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "qwen-token-plan-individual-cn";
		};
		"qwen3.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.6-flash";
			provider: "qwen-token-plan-individual-cn";
		};
		"qwen3.7-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-max";
			provider: "qwen-token-plan-individual-cn";
		};
		"qwen3.7-plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.7-plus";
			provider: "qwen-token-plan-individual-cn";
		};
		"qwen3.8-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-flash";
			provider: "qwen-token-plan-individual-cn";
		};
		"qwen3.8-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen3.8-max";
			provider: "qwen-token-plan-individual-cn";
		};
		"qwen4-max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "qwen4-max";
			provider: "qwen-token-plan-individual-cn";
		};
	};
	readonly together: {
		"MiniMaxAI/MiniMax-M3.1-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "MiniMaxAI/MiniMax-M3.1-Flash";
			provider: "together";
		};
		"Qwen/Qwen3.5-9B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.5-9B";
			provider: "together";
		};
		"Qwen/Qwen3.6-Plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.6-Plus";
			provider: "together";
		};
		"Qwen/Qwen3.7-Max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.7-Max";
			provider: "together";
		};
		"Qwen/Qwen3.7-Plus": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.7-Plus";
			provider: "together";
		};
		"Qwen/Qwen3.8-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen3.8-Flash";
			provider: "together";
		};
		"Qwen/Qwen4-Max": import("./model-types.ts").Model<"openai-completions"> & {
			id: "Qwen/Qwen4-Max";
			provider: "together";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash";
			provider: "together";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash-1017": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash-1017";
			provider: "together";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash-1017-fast": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash-1017-fast";
			provider: "together";
		};
		"deepseek-ai/DeepSeek-V4.1-Flash-1017-spot": import("./model-types.ts").Model<"openai-completions"> & {
			id: "deepseek-ai/DeepSeek-V4.1-Flash-1017-spot";
			provider: "together";
		};
		"elorian-labs/glimpse-1.0": import("./model-types.ts").Model<"openai-completions"> & {
			id: "elorian-labs/glimpse-1.0";
			provider: "together";
		};
		"meta-models/Muse-Glimmer-30B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-models/Muse-Glimmer-30B";
			provider: "together";
		};
		"meta-models/Muse-Spark-Open-816B-A42B": import("./model-types.ts").Model<"openai-completions"> & {
			id: "meta-models/Muse-Spark-Open-816B-A42B";
			provider: "together";
		};
		"moonshotai/Kimi-K3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K3";
			provider: "together";
		};
		"moonshotai/Kimi-K3.1-Pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "moonshotai/Kimi-K3.1-Pro";
			provider: "together";
		};
		"nvidia/NVIDIA-Nemotron-3.5-Super-VL": import("./model-types.ts").Model<"openai-completions"> & {
			id: "nvidia/NVIDIA-Nemotron-3.5-Super-VL";
			provider: "together";
		};
		"ricursive-ai/Ripple-65B-Preview": import("./model-types.ts").Model<"openai-completions"> & {
			id: "ricursive-ai/Ripple-65B-Preview";
			provider: "together";
		};
		"stepfun-ai/Step-5": import("./model-types.ts").Model<"openai-completions"> & {
			id: "stepfun-ai/Step-5";
			provider: "together";
		};
		"tencent/Hy4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "tencent/Hy4";
			provider: "together";
		};
		"thinkingmachines/Inkling-2-Small": import("./model-types.ts").Model<"openai-completions"> & {
			id: "thinkingmachines/Inkling-2-Small";
			provider: "together";
		};
		"zai-org/GLM-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.2";
			provider: "together";
		};
		"zai-org/GLM-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3";
			provider: "together";
		};
		"zai-org/GLM-5.3-Flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "zai-org/GLM-5.3-Flash";
			provider: "together";
		};
	};
	readonly typesafe: {};
	readonly "vercel-ai-gateway": {
		"alibaba/qwen-3-14b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen-3-14b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen-3-30b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen-3-30b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen-3-32b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen-3-32b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3-coder-30b-a3b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3-coder-30b-a3b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3-coder-next": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3-coder-next";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3-next-80b-a3b-instruct": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3-next-80b-a3b-instruct";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3-vl-instruct": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3-vl-instruct";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.5-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.5-flash";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.5-plus": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.5-plus";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.6-27b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.6-27b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.6-35b-a3b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.6-35b-a3b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.6-plus": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.6-plus";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.7-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.7-flash";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.7-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.7-max";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.7-plus": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.7-plus";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-2.4t-a95b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-2.4t-a95b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-27b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-27b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-flash";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-max";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-max-0902": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-max-0902";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-max-prime": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-max-prime";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen3.8-omni-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen3.8-omni-flash";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen4-35b-a3b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen4-35b-a3b";
			provider: "vercel-ai-gateway";
		};
		"alibaba/qwen4-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "alibaba/qwen4-max";
			provider: "vercel-ai-gateway";
		};
		"amazon/ergo-1.0": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "amazon/ergo-1.0";
			provider: "vercel-ai-gateway";
		};
		"amazon/nova-2-lite": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "amazon/nova-2-lite";
			provider: "vercel-ai-gateway";
		};
		"amazon/nova-lite": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "amazon/nova-lite";
			provider: "vercel-ai-gateway";
		};
		"amazon/nova-micro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "amazon/nova-micro";
			provider: "vercel-ai-gateway";
		};
		"amazon/nova-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "amazon/nova-pro";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.1";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5.1-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.1-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.2";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5.2-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.2-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-fable-5.2-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-fable-5.2-fast";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-haiku-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-haiku-4.5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-haiku-4.5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-haiku-4.5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-haiku-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-haiku-5.5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-haiku-5.5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-haiku-5.5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.6";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.6-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.6-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.7";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.7-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.7-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.8": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.8";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.8-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.8-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-4.8-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-4.8-fast";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-5-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5-fast";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5.5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-5.5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5.5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-opus-5.5-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-opus-5.5-fast";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-4.5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-4.6";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-4.6-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-4.6-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-5-batch";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-5.5";
			provider: "vercel-ai-gateway";
		};
		"anthropic/claude-sonnet-5.5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "anthropic/claude-sonnet-5.5-batch";
			provider: "vercel-ai-gateway";
		};
		"bytedance/seed-2.1-turbo": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "bytedance/seed-2.1-turbo";
			provider: "vercel-ai-gateway";
		};
		"callstack/apex": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "callstack/apex";
			provider: "vercel-ai-gateway";
		};
		"cohere/command-a": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "cohere/command-a";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-r1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-r1";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v3.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v3.1";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v3.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v3.2";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v3.2-thinking": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v3.2-thinking";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4-flash";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4-flash-0731": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4-flash-0731";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4-flash-vision-exp": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4-flash-vision-exp";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4-pro";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4-pro-0813": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4-pro-0813";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4.1-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4.1-flash";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4.1-flash-1017": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4.1-flash-1017";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4.1-flash-1017-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4.1-flash-1017-fast";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4.1-flash-1017-ultrafast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4.1-flash-1017-ultrafast";
			provider: "vercel-ai-gateway";
		};
		"deepseek/deepseek-v4.1-flash-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "deepseek/deepseek-v4.1-flash-fast";
			provider: "vercel-ai-gateway";
		};
		"fireworks/ember-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "fireworks/ember-1";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-2.5-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-2.5-flash";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-2.5-flash-lite": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-2.5-flash-lite";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-2.5-flash-lite-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-2.5-flash-lite-batch";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-2.5-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-2.5-pro";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3-flash";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3-flash-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3-flash-batch";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.1-flash-lite": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.1-flash-lite";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.1-flash-lite-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.1-flash-lite-batch";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.1-pro-preview": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.1-pro-preview";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.1-pro-preview-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.1-pro-preview-batch";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.5-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.5-flash";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.5-flash-lite": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.5-flash-lite";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.5-flash-lite-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.5-flash-lite-batch";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.6-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.6-flash";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.6-flash-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.6-flash-batch";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.7-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.7-flash";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-3.8-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-3.8-flash";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-4-argon": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-4-argon";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-4-carbon": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-4-carbon";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-4-hydrogen": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-4-hydrogen";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-4-neon": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-4-neon";
			provider: "vercel-ai-gateway";
		};
		"google/gemini-4-neon-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemini-4-neon-fast";
			provider: "vercel-ai-gateway";
		};
		"google/gemma-4-26b-a4b-it": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemma-4-26b-a4b-it";
			provider: "vercel-ai-gateway";
		};
		"google/gemma-4-31b-it": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "google/gemma-4-31b-it";
			provider: "vercel-ai-gateway";
		};
		"humansand/ampersand-v0.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "humansand/ampersand-v0.1";
			provider: "vercel-ai-gateway";
		};
		"inception/mercury-3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inception/mercury-3";
			provider: "vercel-ai-gateway";
		};
		"inclusionai/ling-3.0-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inclusionai/ling-3.0-flash";
			provider: "vercel-ai-gateway";
		};
		"inclusionai/ling-3.0-flash-fin": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inclusionai/ling-3.0-flash-fin";
			provider: "vercel-ai-gateway";
		};
		"inclusionai/ling-3.0-flash-sante": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inclusionai/ling-3.0-flash-sante";
			provider: "vercel-ai-gateway";
		};
		"inclusionai/ling-3.0-flash-vl": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inclusionai/ling-3.0-flash-vl";
			provider: "vercel-ai-gateway";
		};
		"inclusionai/ling-3.1-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inclusionai/ling-3.1-flash";
			provider: "vercel-ai-gateway";
		};
		"inclusionai/ling-3.1-flash-1019": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "inclusionai/ling-3.1-flash-1019";
			provider: "vercel-ai-gateway";
		};
		"interfaze/interfaze-beta": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "interfaze/interfaze-beta";
			provider: "vercel-ai-gateway";
		};
		"liquid/lfm2.5-24b-a2b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "liquid/lfm2.5-24b-a2b";
			provider: "vercel-ai-gateway";
		};
		"meituan/longcat-2.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meituan/longcat-2.5";
			provider: "vercel-ai-gateway";
		};
		"meta/llama-3.1-70b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/llama-3.1-70b";
			provider: "vercel-ai-gateway";
		};
		"meta/llama-3.1-8b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/llama-3.1-8b";
			provider: "vercel-ai-gateway";
		};
		"meta/llama-3.3-70b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/llama-3.3-70b";
			provider: "vercel-ai-gateway";
		};
		"meta/llama-4-maverick": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/llama-4-maverick";
			provider: "vercel-ai-gateway";
		};
		"meta/llama-4-scout": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/llama-4-scout";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-ember": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-ember";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-ember-1.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-ember-1.1";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-glimmer-30b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-glimmer-30b";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-spark-1.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-spark-1.1";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-spark-1.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-spark-1.2";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-spark-1.2-contributor": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-spark-1.2-contributor";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-spark-1.3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-spark-1.3";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-spark-1.3-contributor": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-spark-1.3-contributor";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-spark-open": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-spark-open";
			provider: "vercel-ai-gateway";
		};
		"meta/muse-wonder-1.0": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "meta/muse-wonder-1.0";
			provider: "vercel-ai-gateway";
		};
		"minimax/minimax-m2.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax/minimax-m2.1";
			provider: "vercel-ai-gateway";
		};
		"minimax/minimax-m2.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax/minimax-m2.5";
			provider: "vercel-ai-gateway";
		};
		"minimax/minimax-m2.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax/minimax-m2.7";
			provider: "vercel-ai-gateway";
		};
		"minimax/minimax-m3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax/minimax-m3";
			provider: "vercel-ai-gateway";
		};
		"minimax/minimax-m3.1-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax/minimax-m3.1-flash";
			provider: "vercel-ai-gateway";
		};
		"minimax/minimax-m4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "minimax/minimax-m4";
			provider: "vercel-ai-gateway";
		};
		"mistral/codestral": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/codestral";
			provider: "vercel-ai-gateway";
		};
		"mistral/ministral-14b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/ministral-14b";
			provider: "vercel-ai-gateway";
		};
		"mistral/ministral-3b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/ministral-3b";
			provider: "vercel-ai-gateway";
		};
		"mistral/ministral-8b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/ministral-8b";
			provider: "vercel-ai-gateway";
		};
		"mistral/mistral-large-3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/mistral-large-3";
			provider: "vercel-ai-gateway";
		};
		"mistral/mistral-large-4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/mistral-large-4";
			provider: "vercel-ai-gateway";
		};
		"mistral/mistral-medium-3.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/mistral-medium-3.5";
			provider: "vercel-ai-gateway";
		};
		"mistral/mistral-nemo": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/mistral-nemo";
			provider: "vercel-ai-gateway";
		};
		"mistral/mistral-small": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mistral/mistral-small";
			provider: "vercel-ai-gateway";
		};
		"mixedbread/toast-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "mixedbread/toast-1";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k2";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k2.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k2.5";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k2.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k2.6";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k2.7-code": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k2.7-code";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k2.7-code-highspeed": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k2.7-code-highspeed";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k3";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k3-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k3-fast";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k3.1-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k3.1-pro";
			provider: "vercel-ai-gateway";
		};
		"moonshotai/kimi-k3.1-pro-highspeed": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "moonshotai/kimi-k3.1-pro-highspeed";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-3-super-120b-a12b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-3-super-120b-a12b";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-3-ultra-550b-a55b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-3-ultra-550b-a55b";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-3.5-lightning": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-3.5-lightning";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-3.5-lightning-free": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-3.5-lightning-free";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-3.5-super-vl": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-3.5-super-vl";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-nano-12b-v2-vl": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-nano-12b-v2-vl";
			provider: "vercel-ai-gateway";
		};
		"nvidia/nemotron-nano-9b-v2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "nvidia/nemotron-nano-9b-v2";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1-mini";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1-mini-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1-mini-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1-mini-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1-mini-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4.1-nano": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4.1-nano";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4o": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4o";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4o-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4o-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4o-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4o-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4o-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4o-mini";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4o-mini-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4o-mini-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-4o-mini-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-4o-mini-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-codex": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-codex";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-mini";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-mini-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-mini-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-mini-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-mini-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-nano": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-nano";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-nano-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-nano-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-pro";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5-pro-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5-pro-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.1-codex": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.1-codex";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.1-codex-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.1-codex-max";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.1-codex-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.1-codex-mini";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.1-thinking": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.1-thinking";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.1-thinking-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.1-thinking-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.2";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.2-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.2-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.2-codex": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.2-codex";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.2-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.2-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.2-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.2-pro";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.3-codex": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.3-codex";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.3-codex-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.3-codex-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-mini";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-mini-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-mini-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-mini-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-mini-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-nano": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-nano";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-nano-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-nano-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.4-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.4-pro";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.5";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.5-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.5-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.5-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.5-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.5-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.5-pro";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.5-pro-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.5-pro-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-luna": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-luna";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-luna-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-luna-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-luna-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-luna-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-sol": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-sol";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-sol-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-sol-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-sol-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-sol-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-terra": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-terra";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-terra-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-terra-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-5.6-terra-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-5.6-terra-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-astra": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-astra";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-astra-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-astra-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-astra-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-astra-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-luna": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-luna";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-luna-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-luna-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-luna-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-luna-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-sol": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-sol";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-sol-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-sol-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6-sol-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6-sol-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.1-sol": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.1-sol";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.1-sol-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.1-sol-batch";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.1-sol-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.1-sol-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.1-terra": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.1-terra";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.1-terra-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.1-terra-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.2-astra": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.2-astra";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.2-astra-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.2-astra-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.2-sol": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.2-sol";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-6.2-sol-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-6.2-sol-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-oss-120b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-oss-120b";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-oss-20b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-oss-20b";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-oss-safeguard-120b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-oss-safeguard-120b";
			provider: "vercel-ai-gateway";
		};
		"openai/gpt-oss-safeguard-20b": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/gpt-oss-safeguard-20b";
			provider: "vercel-ai-gateway";
		};
		"openai/o1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/o1";
			provider: "vercel-ai-gateway";
		};
		"openai/o3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/o3";
			provider: "vercel-ai-gateway";
		};
		"openai/o3-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/o3-fast";
			provider: "vercel-ai-gateway";
		};
		"openai/o3-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/o3-mini";
			provider: "vercel-ai-gateway";
		};
		"openai/o3-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/o3-pro";
			provider: "vercel-ai-gateway";
		};
		"openai/o4-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "openai/o4-mini";
			provider: "vercel-ai-gateway";
		};
		"paperinstruments/ultramarine-1-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "paperinstruments/ultramarine-1-flash";
			provider: "vercel-ai-gateway";
		};
		"particle/particle-1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "particle/particle-1";
			provider: "vercel-ai-gateway";
		};
		"quiverai/arrow-2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "quiverai/arrow-2";
			provider: "vercel-ai-gateway";
		};
		"quiverai/arrow-2-telos": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "quiverai/arrow-2-telos";
			provider: "vercel-ai-gateway";
		};
		"recursive/flint-v1.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "recursive/flint-v1.1";
			provider: "vercel-ai-gateway";
		};
		"reflection/beam": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "reflection/beam";
			provider: "vercel-ai-gateway";
		};
		"reflection/beam-contributor": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "reflection/beam-contributor";
			provider: "vercel-ai-gateway";
		};
		"sakana/fugu-max": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "sakana/fugu-max";
			provider: "vercel-ai-gateway";
		};
		"sakana/fugu-ultra": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "sakana/fugu-ultra";
			provider: "vercel-ai-gateway";
		};
		"sakana/fugu-ultra-v2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "sakana/fugu-ultra-v2";
			provider: "vercel-ai-gateway";
		};
		"sakana/namazu": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "sakana/namazu";
			provider: "vercel-ai-gateway";
		};
		"scaledown/toolcall": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "scaledown/toolcall";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-multi-agent": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-multi-agent";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-multi-agent-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-multi-agent-batch";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-multi-agent-beta": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-multi-agent-beta";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-non-reasoning": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-non-reasoning";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-non-reasoning-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-non-reasoning-batch";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-non-reasoning-beta": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-non-reasoning-beta";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-reasoning": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-reasoning";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-reasoning-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-reasoning-batch";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.20-reasoning-beta": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.20-reasoning-beta";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.3";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.3-batch": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.3-batch";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.5";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.6";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-4.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-4.7";
			provider: "vercel-ai-gateway";
		};
		"spacexai/grok-voice-3.0": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "spacexai/grok-voice-3.0";
			provider: "vercel-ai-gateway";
		};
		"stealth/glyph-cluster": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "stealth/glyph-cluster";
			provider: "vercel-ai-gateway";
		};
		"stepfun/step-3.7-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "stepfun/step-3.7-flash";
			provider: "vercel-ai-gateway";
		};
		"stepfun/step-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "stepfun/step-5";
			provider: "vercel-ai-gateway";
		};
		"stepfun/step-5-preview": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "stepfun/step-5-preview";
			provider: "vercel-ai-gateway";
		};
		"subquadratic/subq-savant-1.4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "subquadratic/subq-savant-1.4";
			provider: "vercel-ai-gateway";
		};
		"tencent/hy3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "tencent/hy3";
			provider: "vercel-ai-gateway";
		};
		"tencent/hy4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "tencent/hy4";
			provider: "vercel-ai-gateway";
		};
		"tencent/hy4-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "tencent/hy4-flash";
			provider: "vercel-ai-gateway";
		};
		"tencent/hy4-preview": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "tencent/hy4-preview";
			provider: "vercel-ai-gateway";
		};
		"thinkingmachines/inkling": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "thinkingmachines/inkling";
			provider: "vercel-ai-gateway";
		};
		"thinkingmachines/inkling-2-mini": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "thinkingmachines/inkling-2-mini";
			provider: "vercel-ai-gateway";
		};
		"thinkingmachines/inkling-2-small": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "thinkingmachines/inkling-2-small";
			provider: "vercel-ai-gateway";
		};
		"thinkingmachines/inkling-small": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "thinkingmachines/inkling-small";
			provider: "vercel-ai-gateway";
		};
		"xiaomi/mimo-v2.6-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "xiaomi/mimo-v2.6-flash";
			provider: "vercel-ai-gateway";
		};
		"xiaomi/mimo-v2.6-pro": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "xiaomi/mimo-v2.6-pro";
			provider: "vercel-ai-gateway";
		};
		"xiaomi/mimo-v2.6-pro-ultraspeed": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "xiaomi/mimo-v2.6-pro-ultraspeed";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.5";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.5-air": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.5-air";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.5v": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.5v";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.6": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.6";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.7": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.7";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.7-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.7-flash";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-4.7-flashx": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-4.7-flashx";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5-turbo": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5-turbo";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.1": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.1";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.2": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.2";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.2-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.2-fast";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.3": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.3";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.3-fast": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.3-fast";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.3-flash": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.3-flash";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.3-flashx": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.3-flashx";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.3-flashx-legal": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.3-flashx-legal";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5.4": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5.4";
			provider: "vercel-ai-gateway";
		};
		"zai/glm-5v-turbo": import("./model-types.ts").Model<"anthropic-messages"> & {
			id: "zai/glm-5v-turbo";
			provider: "vercel-ai-gateway";
		};
	};
	readonly xai: {
		"grok-4.3": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.3";
			provider: "xai";
		};
		"grok-4.5": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.5";
			provider: "xai";
		};
		"grok-4.6": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.6";
			provider: "xai";
		};
		"grok-4.7": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-4.7";
			provider: "xai";
		};
		"grok-5-beta": import("./model-types.ts").Model<"openai-responses"> & {
			id: "grok-5-beta";
			provider: "xai";
		};
	};
	readonly xiaomi: {
		"mimo-v2.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-flash";
			provider: "xiaomi";
		};
		"mimo-v2.6-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro";
			provider: "xiaomi";
		};
		"mimo-v2.6-pro-ultraspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro-ultraspeed";
			provider: "xiaomi";
		};
	};
	readonly "xiaomi-token-plan-ams": {
		"mimo-v2.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-flash";
			provider: "xiaomi-token-plan-ams";
		};
		"mimo-v2.6-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro";
			provider: "xiaomi-token-plan-ams";
		};
		"mimo-v2.6-pro-ultraspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro-ultraspeed";
			provider: "xiaomi-token-plan-ams";
		};
	};
	readonly "xiaomi-token-plan-cn": {
		"mimo-v2.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-flash";
			provider: "xiaomi-token-plan-cn";
		};
		"mimo-v2.6-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro";
			provider: "xiaomi-token-plan-cn";
		};
		"mimo-v2.6-pro-ultraspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro-ultraspeed";
			provider: "xiaomi-token-plan-cn";
		};
	};
	readonly "xiaomi-token-plan-sgp": {
		"mimo-v2.6-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-flash";
			provider: "xiaomi-token-plan-sgp";
		};
		"mimo-v2.6-pro": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro";
			provider: "xiaomi-token-plan-sgp";
		};
		"mimo-v2.6-pro-ultraspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "mimo-v2.6-pro-ultraspeed";
			provider: "xiaomi-token-plan-sgp";
		};
	};
	readonly zai: {
		"glm-4.7": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-4.7";
			provider: "zai";
		};
		"glm-5-turbo": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5-turbo";
			provider: "zai";
		};
		"glm-5.2": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.2";
			provider: "zai";
		};
		"glm-5.2-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.2-highspeed";
			provider: "zai";
		};
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "zai";
		};
		"glm-5.3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3-flash";
			provider: "zai";
		};
		"glm-5.3-highspeed": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3-highspeed";
			provider: "zai";
		};
		"glm-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.4";
			provider: "zai";
		};
	};
	readonly "zai-coding-cn": {
		"glm-5.3": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3";
			provider: "zai-coding-cn";
		};
		"glm-5.3-flash": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.3-flash";
			provider: "zai-coding-cn";
		};
		"glm-5.4": import("./model-types.ts").Model<"openai-completions"> & {
			id: "glm-5.4";
			provider: "zai-coding-cn";
		};
	};
};
```

</details>

Referenced declarations: [`Model`](model-types.md#symbol-model).
