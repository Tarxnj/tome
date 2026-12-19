# typebox/build/type/action/keyof.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/keyof.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `KeyOf`

Kind: function.

```ts
export declare function KeyOf<Type extends TSchema>(type: Type, options?: TSchemaOptions): TKeyOf<Type>;
```

## Symbol `TKeyOf`

Kind: type.

```ts
export type TKeyOf<Type extends TSchema> = (TKeyOfAction<Type>);
```

## Symbol `TKeyOfDeferred`

Kind: type.

```ts
export type TKeyOfDeferred<Type extends TSchema> = (TDeferred<'KeyOf', [Type]>);
```
