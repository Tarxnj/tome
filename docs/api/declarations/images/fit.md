# packages/images/src/fit.ts

[API index](../../README.md)

Source: [`packages/images/src/fit.ts`](../../../../packages/images/src/fit.ts).

## Symbol `FittedImage`

Kind: type.

[Source declaration](../../../../packages/images/src/fit.ts#L5).

```ts
export type FittedImage = {
	readonly kind: "fitted";
	readonly image: ImageContent;
	readonly notes: readonly string[];
} | {
	readonly kind: "omitted";
	readonly note: string;
};
```

Referenced declarations: [`ImageContent`](../ai/model-types.md#symbol-imagecontent).

## Symbol `FittedImages`

Kind: type.

[Source declaration](../../../../packages/images/src/fit.ts#L9).

```ts
export type FittedImages = {
	readonly kind: "unchanged";
} | {
	readonly kind: "fitted";
	readonly content: (TextContent | ImageContent)[];
	readonly notes: readonly string[];
};
```

Referenced declarations: [`ImageContent`](../ai/model-types.md#symbol-imagecontent), [`TextContent`](../ai/model-types.md#symbol-textcontent).

## Symbol `fitImage`

Kind: function.

[Source declaration](../../../../packages/images/src/fit.ts#L39).

```ts
export declare function fitImage(bytes: Uint8Array, mimeType: string, limits: ImageLimits, processor: ImageProcessor, signal?: AbortSignal): Promise<FittedImage>;
```

Referenced declarations: [`FittedImage`](fit.md#symbol-fittedimage), [`ImageLimits`](processor.md#symbol-imagelimits), [`ImageProcessor`](processor.md#symbol-imageprocessor).

## Symbol `fitImages`

Kind: function.

[Source declaration](../../../../packages/images/src/fit.ts#L80).

```ts
export declare function fitImages(content: readonly (TextContent | ImageContent)[], limits: ImageLimits, processor: ImageProcessor, signal?: AbortSignal): Promise<FittedImages>;
```

Referenced declarations: [`FittedImages`](fit.md#symbol-fittedimages), [`ImageContent`](../ai/model-types.md#symbol-imagecontent), [`ImageLimits`](processor.md#symbol-imagelimits), [`ImageProcessor`](processor.md#symbol-imageprocessor), [`TextContent`](../ai/model-types.md#symbol-textcontent).
