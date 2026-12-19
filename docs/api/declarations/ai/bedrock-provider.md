# packages/ai/src/bedrock-provider.ts

[API index](../../README.md)

Source: [`packages/ai/src/bedrock-provider.ts`](../../../../packages/ai/src/bedrock-provider.ts).

## Symbol `bedrockProviderModule`

Kind: value.

[Source declaration](../../../../packages/ai/src/bedrock-provider.ts#L2).

```ts
declare const bedrockProviderModule: {
	stream: import("./provider-options.ts").StreamFunction<"bedrock-converse-stream", import("./api/shared/options.ts").BedrockOptions>;
	streamSimple: import("./provider-options.ts").StreamFunction<"bedrock-converse-stream", import("./provider-options.ts").SimpleStreamOptions>;
};
```

Referenced declarations: [`BedrockOptions`](api/shared/options.md#symbol-bedrockoptions), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions), [`StreamFunction`](provider-options.md#symbol-streamfunction).
