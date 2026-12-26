# typebox/build/type/types/tuple.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/tuple.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsTuple`

Kind: function.

```ts
export declare function IsTuple(value: unknown): value is TTuple;
```

## Symbol `TTuple`

Kind: interface.

```ts
export interface TTuple<Types extends TSchema[] = TSchema[]> extends TSchema {
	'~kind': 'Tuple';
	type: 'array';
	additionalItems: false;
	items: Types;
	minItems: Types['length'];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `additionalItems` | Included above |
| `items` | Included above |
| `minItems` | Included above |

## Symbol `Tuple`

Kind: function.

```ts
export declare function Tuple<Types extends TSchema[]>(types: [...Types], options?: TTupleOptions): TTuple<Types>;
```
