# packages/ai/src/api/bedrock/converse-stream.lazy.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/bedrock/converse-stream.lazy.ts`](../../../../../../packages/ai/src/api/bedrock/converse-stream.lazy.ts).

## Symbol `bedrockConverseStreamApi`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/bedrock/converse-stream.lazy.ts#L14).

```ts
declare const bedrockConverseStreamApi: () => ProviderStreams;
```

Referenced declarations: [`ProviderStreams`](../../provider-options.md#symbol-providerstreams).

## Symbol `setBedrockProviderLoader`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/bedrock/converse-stream.lazy.ts#L7).

```ts
export declare function setBedrockProviderLoader(loader: () => Promise<ProviderStreams>): void;
```

Referenced declarations: [`ProviderStreams`](../../provider-options.md#symbol-providerstreams).

## Symbol `setBedrockProviderModule`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/bedrock/converse-stream.lazy.ts#L4).

```ts
export declare function setBedrockProviderModule(module: ProviderStreams): void;
```

Referenced declarations: [`ProviderStreams`](../../provider-options.md#symbol-providerstreams).
