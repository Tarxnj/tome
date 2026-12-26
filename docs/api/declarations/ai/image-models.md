# packages/ai/src/image-models.ts

[API index](../../README.md)

Source: [`packages/ai/src/image-models.ts`](../../../../packages/ai/src/image-models.ts).

## Symbol `BuiltinImageProvider`

Kind: type.

[Source declaration](../../../../packages/ai/src/image-models.ts#L5).

```ts
export type BuiltinImageProvider = {
	[P in keyof Catalog]: [ImageCatalogId<P>] extends [never] ? never : P;
}[keyof Catalog];
```

Referenced declarations: [`Catalog`](image-models.md#symbol-catalog), [`ImageCatalogId`](image-models.md#symbol-imagecatalogid).

## Symbol `Catalog`

Kind: type.

[Source declaration](../../../../packages/ai/src/image-models.ts#L3).

```ts
type Catalog = typeof IMAGE_MODELS;
```

Referenced declarations: [`IMAGE_MODELS`](models.generated.md#symbol-image_models).

## Symbol `ImageCatalogEntry`

Kind: type.

[Source declaration](../../../../packages/ai/src/image-models.ts#L8).

```ts
type ImageCatalogEntry<P extends BuiltinImageProvider, I extends ImageCatalogId<P>> = Catalog[P][I] extends ImageModel<infer A extends ImageApi> ? ImageModel<A> : never;
```

Referenced declarations: [`BuiltinImageProvider`](image-models.md#symbol-builtinimageprovider), [`Catalog`](image-models.md#symbol-catalog), [`ImageApi`](model-types.md#symbol-imageapi), [`ImageCatalogId`](image-models.md#symbol-imagecatalogid), [`ImageModel`](model-types.md#symbol-imagemodel).

## Symbol `ImageCatalogId`

Kind: type.

[Source declaration](../../../../packages/ai/src/image-models.ts#L4).

```ts
type ImageCatalogId<P extends keyof Catalog> = keyof Catalog[P] & string;
```

Referenced declarations: [`Catalog`](image-models.md#symbol-catalog).

## Symbol `getImageModel`

Kind: function.

[Source declaration](../../../../packages/ai/src/image-models.ts#L16).

```ts
export declare function getImageModel<P extends BuiltinImageProvider, I extends ImageCatalogId<P>>(provider: P, id: I): ImageCatalogEntry<P, I>;
```

Referenced declarations: [`BuiltinImageProvider`](image-models.md#symbol-builtinimageprovider), [`ImageCatalogEntry`](image-models.md#symbol-imagecatalogentry), [`ImageCatalogId`](image-models.md#symbol-imagecatalogid).

## Symbol `getImageModels`

Kind: function.

[Source declaration](../../../../packages/ai/src/image-models.ts#L22).

```ts
export declare function getImageModels<P extends BuiltinImageProvider>(provider: P): ImageCatalogEntry<P, ImageCatalogId<P>>[];
```

Referenced declarations: [`BuiltinImageProvider`](image-models.md#symbol-builtinimageprovider), [`ImageCatalogEntry`](image-models.md#symbol-imagecatalogentry), [`ImageCatalogId`](image-models.md#symbol-imagecatalogid).

## Symbol `getImageProviders`

Kind: function.

[Source declaration](../../../../packages/ai/src/image-models.ts#L25).

```ts
export declare function getImageProviders(): BuiltinImageProvider[];
```

Referenced declarations: [`BuiltinImageProvider`](image-models.md#symbol-builtinimageprovider).
