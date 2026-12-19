# typebox/build/type/action/with.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/with.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `TWith`

Kind: type.

```ts
export type TWith<Type extends TSchema, Options extends TSchema> = (Type & Options);
```

## Symbol `With`

Kind: function.

```ts
export declare function With<Type extends TSchema, const Options extends TSchema>(type: Type, options: Options): TWithAction<Type, Options>;
```
