# typebox/build/type/types/array.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/array.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsArray`

Kind: function.

```ts
export declare function IsArray(value: unknown): value is TArray;
```

## Symbol `TArray`

Kind: interface.

```ts
export interface TArray<Type extends TSchema = TSchema> extends TSchema {
	'~kind': 'Array';
	type: 'array';
	items: Type;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `items` | Included above |

## Symbol `_Array_`

Kind: function.

```ts
export declare function _Array_<Type extends TSchema>(items: Type, options?: TArrayOptions): TArray<Type>;
```
