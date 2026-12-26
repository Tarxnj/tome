# typebox/build/type/action/partial.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/partial.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Partial`

Kind: function.

```ts
export declare function Partial<Type extends TSchema>(type: Type, options?: TSchemaOptions): TPartial<Type>;
```

## Symbol `TPartial`

Kind: type.

```ts
export type TPartial<Type extends TSchema> = (TPartialAction<Type>);
```

## Symbol `TPartialDeferred`

Kind: type.

```ts
export type TPartialDeferred<Type extends TSchema> = (TDeferred<'Partial', [Type]>);
```
