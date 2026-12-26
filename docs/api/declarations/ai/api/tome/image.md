# packages/ai/src/api/tome/image.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/tome/image.ts`](../../../../../../packages/ai/src/api/tome/image.ts).

## Symbol `TomeImageOptions`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/tome/image.ts#L15).

```ts
export interface TomeImageOptions extends ImagesOptions {
	sessionId?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `sessionId` | [Source](../../../../../../packages/ai/src/api/tome/image.ts#L16) |

Referenced declarations: [`ImagesOptions`](../../provider-options.md#symbol-imagesoptions).

## Symbol `TomeImageRequest`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/tome/image.ts#L18).

```ts
export type TomeImageRequest = {
	model: string;
	context: ImagesContext;
	options?: Pick<TomeImageOptions, "aspectRatio" | "size" | "sessionId" | "metadata">;
};
```

Referenced declarations: [`ImagesContext`](../../message-types.md#symbol-imagescontext), [`TomeImageOptions`](image.md#symbol-tomeimageoptions).

## Symbol `TomeImageResponse`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/tome/image.ts#L23).

```ts
export type TomeImageResponse = {
	output: ImagesOutputContent[];
	usage?: Usage;
	responseId?: string;
};
```

Referenced declarations: [`ImagesOutputContent`](../../message-types.md#symbol-imagesoutputcontent), [`Usage`](../../message-types.md#symbol-usage).

## Symbol `generateImages`

Kind: value.

[Source declaration](../../../../../../packages/ai/src/api/tome/image.ts#L53).

```ts
declare const generateImages: ImagesFunction<TomeImageOptions>;
```

Referenced declarations: [`ImagesFunction`](../../provider-options.md#symbol-imagesfunction), [`TomeImageOptions`](image.md#symbol-tomeimageoptions).
