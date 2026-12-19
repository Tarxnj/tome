# typebox/build/type/action/constructor_parameters.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/constructor_parameters.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `ConstructorParameters`

Kind: function.

```ts
export declare function ConstructorParameters<Type extends TSchema>(type: Type, options?: TSchemaOptions): TConstructorParameters<Type>;
```

## Symbol `TConstructorParameters`

Kind: type.

```ts
export type TConstructorParameters<Type extends TSchema> = (TConstructorParametersAction<Type>);
```

## Symbol `TConstructorParametersDeferred`

Kind: type.

```ts
export type TConstructorParametersDeferred<Type extends TSchema> = (TDeferred<'ConstructorParameters', [Type]>);
```
