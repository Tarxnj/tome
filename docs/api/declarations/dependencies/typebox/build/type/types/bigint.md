# typebox/build/type/types/bigint.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/bigint.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `BigInt`

Kind: function.

```ts
export declare function BigInt(options?: TNumberOptions): TBigInt;
```

## Symbol `IsBigInt`

Kind: function.

```ts
export declare function IsBigInt(value: unknown): value is TBigInt;
```

## Symbol `TBigInt`

Kind: interface.

```ts
export interface TBigInt extends TSchema {
	'~kind': 'BigInt';
	type: 'bigint';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
