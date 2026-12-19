# typebox/build/type/types/_immutable.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/_immutable.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Immutable`

Kind: function.

```ts
export declare function Immutable<Type extends TSchema>(type: Type): TAddImmutable<Type>;
```

## Symbol `IsImmutable`

Kind: function.

```ts
export declare function IsImmutable(value: unknown): value is TImmutable<TSchema>;
```

## Symbol `TImmutable`

Kind: type.

```ts
export type TImmutable<Type extends TSchema = TSchema> = (Type & {
	'~immutable': true;
});
```
