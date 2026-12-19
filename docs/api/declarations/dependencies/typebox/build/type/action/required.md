# typebox/build/type/action/required.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/required.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Required`

Kind: function.

```ts
export declare function Required<Type extends TSchema>(type: Type, options?: TSchemaOptions): TRequired<Type>;
```

## Symbol `TRequired`

Kind: type.

```ts
export type TRequired<Type extends TSchema> = (TRequiredAction<Type>);
```

## Symbol `TRequiredDeferred`

Kind: type.

```ts
export type TRequiredDeferred<Type extends TSchema> = (TDeferred<'Required', [Type]>);
```
