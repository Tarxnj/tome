# typebox/build/type/types/unknown.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/unknown.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsUnknown`

Kind: function.

```ts
export declare function IsUnknown(value: unknown): value is TUnknown;
```

## Symbol `TUnknown`

Kind: interface.

```ts
export interface TUnknown extends TSchema {
	'~kind': 'Unknown';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |

## Symbol `Unknown`

Kind: function.

```ts
export declare function Unknown(options?: TSchemaOptions): TUnknown;
```
