# typebox/build/type/action/non_nullable.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/non_nullable.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `NonNullable`

Kind: function.

```ts
export declare function NonNullable<Type extends TSchema>(type: Type, options?: TSchemaOptions): TNonNullable<Type>;
```

## Symbol `TNonNullable`

Kind: type.

```ts
export type TNonNullable<Type extends TSchema> = (TNonNullableAction<Type>);
```

## Symbol `TNonNullableDeferred`

Kind: type.

```ts
export type TNonNullableDeferred<Type extends TSchema> = (TDeferred<'NonNullable', [Type]>);
```
