# packages/ai/src/images-api-registry.ts

[API index](../../README.md)

Source: [`packages/ai/src/images-api-registry.ts`](../../../../packages/ai/src/images-api-registry.ts).

## Symbol `ImagesApiFunction`

Kind: type.

[Source declaration](../../../../packages/ai/src/images-api-registry.ts#L2).

```ts
export type ImagesApiFunction = (model: ImageModel<ImageApi>, context: ImagesContext, options?: ImagesOptions) => Promise<AssistantImages>;
```

Referenced declarations: [`AssistantImages`](message-types.md#symbol-assistantimages), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageModel`](model-types.md#symbol-imagemodel), [`ImagesContext`](message-types.md#symbol-imagescontext), [`ImagesOptions`](provider-options.md#symbol-imagesoptions).

## Symbol `ImagesApiProvider`

Kind: interface.

[Source declaration](../../../../packages/ai/src/images-api-registry.ts#L7).

```ts
export interface ImagesApiProvider<A extends ImageApi = ImageApi, O extends ImagesOptions = ImagesOptions> {
	api: A;
	generateImages: ImagesFunction<O>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../packages/ai/src/images-api-registry.ts#L8) |
| `generateImages` | [Source](../../../../packages/ai/src/images-api-registry.ts#L9) |

Referenced declarations: [`ImageApi`](model-types.md#symbol-imageapi), [`ImagesFunction`](provider-options.md#symbol-imagesfunction), [`ImagesOptions`](provider-options.md#symbol-imagesoptions).

## Symbol `getImagesApiProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/images-api-registry.ts#L32).

```ts
export declare function getImagesApiProvider(api: ImageApi): ImagesApiProvider | undefined;
```

Referenced declarations: [`ImageApi`](model-types.md#symbol-imageapi), [`ImagesApiProvider`](images-api-registry.md#symbol-imagesapiprovider).

## Symbol `registerImagesApiProvider`

Kind: function.

[Source declaration](../../../../packages/ai/src/images-api-registry.ts#L12).

```ts
export declare function registerImagesApiProvider<A extends ImageApi, O extends ImagesOptions>(provider: ImagesApiProvider<A, O>, sourceId?: string): void;
```

Referenced declarations: [`ImageApi`](model-types.md#symbol-imageapi), [`ImagesApiProvider`](images-api-registry.md#symbol-imagesapiprovider), [`ImagesOptions`](provider-options.md#symbol-imagesoptions).
