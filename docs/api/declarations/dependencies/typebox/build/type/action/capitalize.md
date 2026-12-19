# typebox/build/type/action/capitalize.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/capitalize.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Capitalize`

Kind: function.

```ts
export declare function Capitalize<Type extends TSchema>(type: Type, options?: TSchemaOptions): TCapitalize<Type>;
```

## Symbol `TCapitalize`

Kind: type.

```ts
export type TCapitalize<Type extends TSchema> = (TCapitalizeAction<Type>);
```

## Symbol `TCapitalizeDeferred`

Kind: type.

```ts
export type TCapitalizeDeferred<Type extends TSchema> = (TDeferred<'Capitalize', [Type]>);
```
