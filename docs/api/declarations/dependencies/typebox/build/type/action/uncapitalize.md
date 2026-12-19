# typebox/build/type/action/uncapitalize.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/uncapitalize.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `TUncapitalize`

Kind: type.

```ts
export type TUncapitalize<Type extends TSchema> = (TUncapitalizeAction<Type>);
```

## Symbol `TUncapitalizeDeferred`

Kind: type.

```ts
export type TUncapitalizeDeferred<Type extends TSchema> = (TDeferred<'Uncapitalize', [Type]>);
```

## Symbol `Uncapitalize`

Kind: function.

```ts
export declare function Uncapitalize<Type extends TSchema>(type: Type, options?: TSchemaOptions): TUncapitalize<Type>;
```
