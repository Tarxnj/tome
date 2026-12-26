# typebox/build/type/action/lowercase.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/lowercase.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Lowercase`

Kind: function.

```ts
export declare function Lowercase<Type extends TSchema>(type: Type, options?: TSchemaOptions): TLowercase<Type>;
```

## Symbol `TLowercase`

Kind: type.

```ts
export type TLowercase<Type extends TSchema> = (TLowercaseAction<Type>);
```

## Symbol `TLowercaseDeferred`

Kind: type.

```ts
export type TLowercaseDeferred<Type extends TSchema> = (TDeferred<'Lowercase', [Type]>);
```
