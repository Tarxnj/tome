# typebox/build/type/types/static.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/static.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Static`

Kind: type.

```ts
export type Static<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticNoInfer<Result>;
```

## Symbol `StaticDecode`

Kind: type.

```ts
export type StaticDecode<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Decode', Context, {}, Type>> = StaticNoInfer<Result>;
```

## Symbol `StaticEncode`

Kind: type.

```ts
export type StaticEncode<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticNoInfer<Result>;
```

## Symbol `StaticParse`

Kind: type.

```ts
export type StaticParse<Type extends TSchema, Context extends TProperties = {}, Result extends unknown = StaticType<'Encode', Context, {}, Type>> = StaticNoInfer<Result>;
```
