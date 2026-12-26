# typebox/build/type/types/union.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/union.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsUnion`

Kind: function.

```ts
export declare function IsUnion(value: unknown): value is TUnion;
```

## Symbol `TUnion`

Kind: interface.

```ts
export interface TUnion<Types extends TSchema[] = TSchema[]> extends TSchema {
	'~kind': 'Union';
	anyOf: Types;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `anyOf` | Included above |

## Symbol `Union`

Kind: function.

```ts
export declare function Union<Types extends TSchema[]>(anyOf: [...Types], options?: TSchemaOptions): TUnion<Types>;
```
