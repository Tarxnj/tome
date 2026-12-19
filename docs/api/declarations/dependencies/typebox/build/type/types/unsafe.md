# typebox/build/type/types/unsafe.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/unsafe.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsUnsafe`

Kind: function.

```ts
export declare function IsUnsafe(value: unknown): value is TUnsafe;
```

## Symbol `TUnsafe`

Kind: interface.

```ts
export interface TUnsafe<Type extends unknown = unknown> extends TSchema {
	'~unsafe': Type;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~unsafe'` | Included above |

## Symbol `Unsafe`

Kind: function.

```ts
export declare function Unsafe<Type extends unknown>(schema: TSchema): TUnsafe<Type>;
```
