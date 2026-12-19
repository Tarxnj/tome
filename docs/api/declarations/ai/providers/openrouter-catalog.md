# packages/ai/src/providers/openrouter-catalog.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/openrouter-catalog.ts`](../../../../../packages/ai/src/providers/openrouter-catalog.ts).

## Symbol `OpenRouterModel`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L21).

```ts
export interface OpenRouterModel {
	id: string;
	context_length?: number | null;
	top_provider?: {
		context_length?: number | null;
		max_completion_tokens?: number | null;
	};
	pricing?: OpenRouterPricing;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L22) |
| `context_length` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L23) |
| `top_provider` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L24) |
| `pricing` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L25) |

Referenced declarations: [`OpenRouterPricing`](openrouter-catalog.md#symbol-openrouterpricing).

## Symbol `OpenRouterPricing`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L3).

```ts
export interface OpenRouterPricing {
	prompt?: string;
	completion?: string;
	image_output?: string;
	input_cache_read?: string;
	input_cache_write?: string;
	overrides?: OpenRouterPricingOverride[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `prompt` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L4) |
| `completion` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L5) |
| `image_output` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L6) |
| `input_cache_read` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L7) |
| `input_cache_write` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L8) |
| `overrides` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L9) |

Referenced declarations: [`OpenRouterPricingOverride`](openrouter-catalog.md#symbol-openrouterpricingoverride).

## Symbol `OpenRouterPricingOverride`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L11).

```ts
export interface OpenRouterPricingOverride {
	min_prompt_tokens?: number;
	utc_start?: number;
	utc_end?: number;
	utc_days?: string[];
	prompt?: string;
	completion?: string;
	input_cache_read?: string;
	input_cache_write?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `min_prompt_tokens` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L12) |
| `utc_start` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L13) |
| `utc_end` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L14) |
| `utc_days` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L15) |
| `prompt` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L16) |
| `completion` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L17) |
| `input_cache_read` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L18) |
| `input_cache_write` | [Source](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L19) |

## Symbol `openRouterCost`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L40).

```ts
export declare function openRouterCost(pricing: OpenRouterPricing | undefined): ModelCost;
```

Referenced declarations: [`ModelCost`](model-schema.md#symbol-modelcost), [`OpenRouterPricing`](openrouter-catalog.md#symbol-openrouterpricing).

## Symbol `openRouterImageCost`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/openrouter-catalog.ts#L58).

```ts
export declare function openRouterImageCost(pricing: OpenRouterPricing | undefined): ModelCost;
```

Referenced declarations: [`ModelCost`](model-schema.md#symbol-modelcost), [`OpenRouterPricing`](openrouter-catalog.md#symbol-openrouterpricing).
