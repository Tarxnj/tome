# packages/images/src/node.ts

[API index](../../README.md)

Source: [`packages/images/src/node.ts`](../../../../packages/images/src/node.ts).

## Symbol `NodePhotonImagesOptions`

Kind: type.

[Source declaration](../../../../packages/images/src/node.ts#L10).

```ts
export type NodePhotonImagesOptions = {
	readonly worker?: boolean;
	readonly idleMs?: number;
};
```

## Symbol `createNodePhotonImages`

Kind: function.

[Source declaration](../../../../packages/images/src/node.ts#L102).

```ts
export declare function createNodePhotonImages(options?: NodePhotonImagesOptions): Promise<ImageProcessor>;
```

Referenced declarations: [`ImageProcessor`](processor.md#symbol-imageprocessor), [`NodePhotonImagesOptions`](node.md#symbol-nodephotonimagesoptions).
