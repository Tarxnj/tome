# typebox/build/type/types/_readonly.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/_readonly.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsReadonly`

Kind: function.

```ts
export declare function IsReadonly(value: unknown): value is TReadonly<TSchema>;
```

## Symbol `Readonly`

Kind: function.

```ts
export declare function Readonly<Type extends TSchema>(type: Type): TAddReadonly<Type>;
```

## Symbol `TReadonly`

Kind: type.

```ts
export type TReadonly<Type extends TSchema = TSchema> = (Type & {
	'~readonly': true;
});
```
