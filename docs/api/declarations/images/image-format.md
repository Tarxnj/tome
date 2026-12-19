# packages/images/src/image-format.ts

[API index](../../README.md)

Source: [`packages/images/src/image-format.ts`](../../../../packages/images/src/image-format.ts).

## Symbol `ByteSource`

Kind: type.

[Source declaration](../../../../packages/images/src/image-format.ts#L1).

```ts
export type ByteSource = {
	readonly size: number;
	read(offset: number, length: number): Promise<Uint8Array>;
};
```

## Symbol `detectSupportedImageMimeType`

Kind: function.

[Source declaration](../../../../packages/images/src/image-format.ts#L18).

```ts
export declare function detectSupportedImageMimeType(bytes: Uint8Array): string | undefined;
```

## Symbol `detectSupportedImageMimeTypeOf`

Kind: function.

[Source declaration](../../../../packages/images/src/image-format.ts#L60).

```ts
export declare function detectSupportedImageMimeTypeOf(source: ByteSource): Promise<string | undefined>;
```

Referenced declarations: [`ByteSource`](image-format.md#symbol-bytesource).

## Symbol `imageDimensions`

Kind: function.

[Source declaration](../../../../packages/images/src/image-format.ts#L82).

```ts
export declare function imageDimensions(bytes: Uint8Array, mimeType: string): {
	readonly width: number;
	readonly height: number;
} | undefined;
```
