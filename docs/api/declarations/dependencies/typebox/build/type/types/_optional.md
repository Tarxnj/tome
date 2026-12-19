# typebox/build/type/types/_optional.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/_optional.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsOptional`

Kind: function.

```ts
export declare function IsOptional(value: unknown): value is TOptional<TSchema>;
```

## Symbol `Optional`

Kind: function.

```ts
export declare function Optional<Type extends TSchema>(type: Type): TAddOptional<Type>;
```

## Symbol `TOptional`

Kind: type.

```ts
export type TOptional<Type extends TSchema = TSchema> = (Type & {
	'~optional': true;
});
```
