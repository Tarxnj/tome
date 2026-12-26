# packages/spine/src/http/compression.ts

[API index](../../../README.md)

Source: [`packages/spine/src/http/compression.ts`](../../../../../packages/spine/src/http/compression.ts).

## Symbol `AssetEncoding`

Kind: type.

[Source declaration](../../../../../packages/spine/src/http/compression.ts#L7).

```ts
export type AssetEncoding = (typeof variants)[number];
```

Referenced declarations: [`variants`](compression.md#symbol-variants).

## Symbol `assetEncoding`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/compression.ts#L19).

```ts
export declare function assetEncoding(accept: string | undefined, available: (encoding: AssetEncoding) => boolean): AssetEncoding | "identity" | undefined;
```

Referenced declarations: [`AssetEncoding`](compression.md#symbol-assetencoding).

## Symbol `compressAsset`

Kind: function.

[Source declaration](../../../../../packages/spine/src/http/compression.ts#L10).

```ts
export declare function compressAsset(source: Uint8Array): Promise<Record<AssetEncoding, Buffer>>;
```

Referenced declarations: [`AssetEncoding`](compression.md#symbol-assetencoding).

## Symbol `variants`

Kind: value.

[Source declaration](../../../../../packages/spine/src/http/compression.ts#L6).

```ts
declare const variants: readonly ["br", "gzip"];
```
