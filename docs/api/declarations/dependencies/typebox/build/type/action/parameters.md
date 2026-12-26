# typebox/build/type/action/parameters.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/parameters.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Parameters`

Kind: function.

```ts
export declare function Parameters<Type extends TSchema>(type: Type, options?: TSchemaOptions): TParameters<Type>;
```

## Symbol `TParameters`

Kind: type.

```ts
export type TParameters<Type extends TSchema> = (TParametersAction<Type>);
```

## Symbol `TParametersDeferred`

Kind: type.

```ts
export type TParametersDeferred<Type extends TSchema> = (TDeferred<'Parameters', [Type]>);
```
