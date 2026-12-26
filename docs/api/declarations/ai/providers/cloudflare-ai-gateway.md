# packages/ai/src/providers/cloudflare-ai-gateway.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/cloudflare-ai-gateway.ts`](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.ts).

## Symbol `GatewayApi`

Kind: type.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.ts#L8).

```ts
type GatewayApi = "anthropic-messages" | "openai-completions" | "openai-responses";
```

## Symbol `cloudflareAIGatewayProvider`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-ai-gateway.ts#L9).

```ts
export declare function cloudflareAIGatewayProvider(): Provider<GatewayApi>;
```

Referenced declarations: [`GatewayApi`](cloudflare-ai-gateway.md#symbol-gatewayapi), [`Provider`](../model-registry.md#symbol-provider).
