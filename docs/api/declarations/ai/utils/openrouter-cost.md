# packages/ai/src/utils/openrouter-cost.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/openrouter-cost.ts`](../../../../../packages/ai/src/utils/openrouter-cost.ts).

## Symbol `OpenRouterUsageAccounting`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/openrouter-cost.ts#L3).

```ts
export interface OpenRouterUsageAccounting {
	cost: number | null;
	is_byok: boolean;
	cost_details: {
		upstream_inference_cost: number | null;
		upstream_inference_prompt_cost: number;
		upstream_inference_completions_cost: number;
		server_tool_cost?: number | null;
	} | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `cost` | [Source](../../../../../packages/ai/src/utils/openrouter-cost.ts#L4) |
| `is_byok` | [Source](../../../../../packages/ai/src/utils/openrouter-cost.ts#L5) |
| `cost_details` | [Source](../../../../../packages/ai/src/utils/openrouter-cost.ts#L6) |

## Symbol `applyOpenRouterReportedCost`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/openrouter-cost.ts#L26).

```ts
export declare function applyOpenRouterReportedCost(usage: Usage, reported: unknown): void;
```

Referenced declarations: [`Usage`](../message-types.md#symbol-usage).

## Symbol `isOpenRouterModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/openrouter-cost.ts#L17).

```ts
export declare function isOpenRouterModel(model: {
	provider: string;
	baseUrl: string;
}): boolean;
```
