# packages/images/src/processor.ts

[API index](../../README.md)

Source: [`packages/images/src/processor.ts`](../../../../packages/images/src/processor.ts).

## Symbol `DEFAULT_IMAGE_LIMITS`

Kind: value.

[Source declaration](../../../../packages/images/src/processor.ts#L4).

```ts
declare const DEFAULT_IMAGE_LIMITS: ImageLimits;
```

Referenced declarations: [`ImageLimits`](processor.md#symbol-imagelimits).

## Symbol `INLINE_IMAGE_TYPES`

Kind: value.

[Source declaration](../../../../packages/images/src/processor.ts#L45).

```ts
declare const INLINE_IMAGE_TYPES: ReadonlySet<string>;
```

## Symbol `ImageLimits`

Kind: type.

[Source declaration](../../../../packages/images/src/processor.ts#L3).

```ts
export type ImageLimits = {
	readonly maxWidth: number;
	readonly maxHeight: number;
	readonly maxBytes: number;
};
```

## Symbol `ImageProcessor`

Kind: type.

[Source declaration](../../../../packages/images/src/processor.ts#L22).

```ts
export type ImageProcessor = {
	prepare(bytes: Uint8Array, mimeType: string, limits: ImageLimits): Promise<PreparedImage | undefined>;
};
```

Referenced declarations: [`ImageLimits`](processor.md#symbol-imagelimits), [`PreparedImage`](processor.md#symbol-preparedimage).

## Symbol `PreparedImage`

Kind: type.

[Source declaration](../../../../packages/images/src/processor.ts#L13).

```ts
export type PreparedImage = {
	readonly data: string;
	readonly mimeType: string;
	readonly resized?: {
		readonly from: {
			readonly width: number;
			readonly height: number;
		};
		readonly to: {
			readonly width: number;
			readonly height: number;
		};
	};
	readonly convertedFrom?: string;
};
```

## Symbol `base64Length`

Kind: value.

[Source declaration](../../../../packages/images/src/processor.ts#L46).

```ts
declare const base64Length: (size: number) => number;
```

## Symbol `fromBase64`

Kind: function.

[Source declaration](../../../../packages/images/src/processor.ts#L53).

```ts
export declare function fromBase64(data: string): Uint8Array;
```

## Symbol `imageLimits`

Kind: function.

[Source declaration](../../../../packages/images/src/processor.ts#L5).

```ts
export declare function imageLimits(model: Model<Api> | undefined): ImageLimits;
```

Referenced declarations: [`Api`](../ai/model-types.md#symbol-api), [`ImageLimits`](processor.md#symbol-imagelimits), [`Model`](../ai/model-types.md#symbol-model).

## Symbol `preparedNotes`

Kind: function.

[Source declaration](../../../../packages/images/src/processor.ts#L30).

```ts
export declare function preparedNotes(image: PreparedImage): string[];
```

Referenced declarations: [`PreparedImage`](processor.md#symbol-preparedimage).

## Symbol `toBase64`

Kind: function.

[Source declaration](../../../../packages/images/src/processor.ts#L47).

```ts
export declare function toBase64(bytes: Uint8Array): string;
```
