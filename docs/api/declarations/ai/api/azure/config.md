# packages/ai/src/api/azure/config.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/azure/config.ts`](../../../../../../packages/ai/src/api/azure/config.ts).

## Symbol `resolveAzureBaseUrl`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/azure/config.ts#L16).

```ts
export declare function resolveAzureBaseUrl(model: Pick<Model<Api>, "baseUrl">, options?: AzureEndpointOptions): string;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AzureEndpointOptions`](../shared/options.md#symbol-azureendpointoptions), [`Model`](../../model-types.md#symbol-model).

## Symbol `resolveAzureConfig`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/azure/config.ts#L40).

```ts
export declare function resolveAzureConfig(model: Pick<Model<Api>, "baseUrl">, options?: AzureEndpointOptions): {
	baseUrl: string;
	apiVersion: string;
};
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AzureEndpointOptions`](../shared/options.md#symbol-azureendpointoptions), [`Model`](../../model-types.md#symbol-model).

## Symbol `resolveDeploymentName`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/azure/config.ts#L7).

```ts
export declare function resolveDeploymentName(model: Pick<Model<Api>, "id">, options?: AzureEndpointOptions): string;
```

Referenced declarations: [`Api`](../../model-types.md#symbol-api), [`AzureEndpointOptions`](../shared/options.md#symbol-azureendpointoptions), [`Model`](../../model-types.md#symbol-model).
