# typebox/build/type/action/return_type.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/return_type.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `ReturnType`

Kind: function.

```ts
export declare function ReturnType<Type extends TSchema>(type: Type, options?: TSchemaOptions): TReturnType<Type>;
```

## Symbol `TReturnType`

Kind: type.

```ts
export type TReturnType<Type extends TSchema> = (TReturnTypeAction<Type>);
```

## Symbol `TReturnTypeDeferred`

Kind: type.

```ts
export type TReturnTypeDeferred<Type extends TSchema> = (TDeferred<'ReturnType', [Type]>);
```
