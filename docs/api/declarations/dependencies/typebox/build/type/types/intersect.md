# typebox/build/type/types/intersect.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/intersect.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Intersect`

Kind: function.

```ts
export declare function Intersect<Types extends TSchema[]>(types: [...Types], options?: TIntersectOptions): TIntersect<Types>;
```

## Symbol `IsIntersect`

Kind: function.

```ts
export declare function IsIntersect(value: unknown): value is TIntersect;
```

## Symbol `TIntersect`

Kind: interface.

```ts
export interface TIntersect<Types extends TSchema[] = TSchema[]> extends TSchema {
	'~kind': 'Intersect';
	allOf: Types;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `allOf` | Included above |
