# typebox/build/type/action/extract.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/extract.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Extract`

Kind: function.

```ts
export declare function Extract<Left extends TSchema, Right extends TSchema>(left: Left, right: Right, options?: TSchemaOptions): TExtract<Left, Right>;
```

## Symbol `TExtract`

Kind: type.

```ts
export type TExtract<Left extends TSchema, Right extends TSchema> = (TExtractAction<Left, Right>);
```

## Symbol `TExtractDeferred`

Kind: type.

```ts
export type TExtractDeferred<Left extends TSchema, Right extends TSchema> = (TDeferred<'Extract', [Left, Right]>);
```
