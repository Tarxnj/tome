# packages/ai/src/providers/cloudflare-endpoints.ts

[API index](../../../README.md)

Source: [`packages/ai/src/providers/cloudflare-endpoints.ts`](../../../../../packages/ai/src/providers/cloudflare-endpoints.ts).

## Symbol `cloudflareClassifier`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-endpoints.ts#L42).

```ts
export declare function cloudflareClassifier(api: ProviderClassifier): ProviderClassifier;
```

Referenced declarations: [`ProviderClassifier`](../provider-options.md#symbol-providerclassifier).

## Symbol `cloudflareStreams`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-endpoints.ts#L21).

```ts
export declare function cloudflareStreams(api: ProviderStreams): ProviderStreams;
```

Referenced declarations: [`ProviderStreams`](../provider-options.md#symbol-providerstreams).

## Symbol `resolveCloudflareModel`

Kind: function.

[Source declaration](../../../../../packages/ai/src/providers/cloudflare-endpoints.ts#L3).

```ts
export declare function resolveCloudflareModel<M extends {
	baseUrl: string;
}>(model: M, env: ProviderEnv | undefined): M;
```

Referenced declarations: [`ProviderEnv`](../provider-options.md#symbol-providerenv).
