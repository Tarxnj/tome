# packages/ai/src/api/cloudflare/ai-binding.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/cloudflare/ai-binding.ts`](../../../../../../packages/ai/src/api/cloudflare/ai-binding.ts).

## Symbol `AiBinding`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/cloudflare/ai-binding.ts#L2).

```ts
export interface AiBinding {
	aiGatewayLogId: string | null;
	fetch?(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `aiGatewayLogId` | [Source](../../../../../../packages/ai/src/api/cloudflare/ai-binding.ts#L3) |
| `fetch` | [Source](../../../../../../packages/ai/src/api/cloudflare/ai-binding.ts#L4) |

## Symbol `CLOUDFLARE_GATEWAY_BINDING_AUTH_SENTINEL`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/cloudflare/ai-binding.ts#L6).

```ts
declare const CLOUDFLARE_GATEWAY_BINDING_AUTH_SENTINEL = "cloudflare-gateway-binding";
```

## Symbol `createAiBindingFetch`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/cloudflare/ai-binding.ts#L7).

```ts
export declare function createAiBindingFetch(binding: AiBinding): FetchFunction;
```

Referenced declarations: [`AiBinding`](ai-binding.md#symbol-aibinding), [`FetchFunction`](../../provider-options.md#symbol-fetchfunction).
