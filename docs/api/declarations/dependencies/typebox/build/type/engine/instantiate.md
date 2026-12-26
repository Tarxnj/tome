# typebox/build/type/engine/instantiate.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/engine/instantiate.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Instantiate`

Kind: function.

```ts
export declare function Instantiate<Context extends TProperties, Type extends TSchema>(context: Context, type: Type): TInstantiate<Context, Type>;
```

## Symbol `TInstantiate`

Kind: type.

```ts
export type TInstantiate<Context extends TProperties, Type extends TSchema> = (TInstantiateType<Context, TState<[], []>, Type>);
```
