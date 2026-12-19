# typebox/build/type/types/number.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/number.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsNumber`

Kind: function.

```ts
export declare function IsNumber(value: unknown): value is TNumber;
```

## Symbol `Number`

Kind: function.

```ts
export declare function Number(options?: TNumberOptions): TNumber;
```

## Symbol `TNumber`

Kind: interface.

```ts
export interface TNumber extends TSchema {
	'~kind': 'Number';
	type: 'number';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
