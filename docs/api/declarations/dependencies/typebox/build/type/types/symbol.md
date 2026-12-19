# typebox/build/type/types/symbol.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/symbol.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsSymbol`

Kind: function.

```ts
export declare function IsSymbol(value: unknown): value is TSymbol;
```

## Symbol `Symbol`

Kind: function.

```ts
export declare function Symbol(options?: TSchemaOptions): TSymbol;
```

## Symbol `TSymbol`

Kind: interface.

```ts
export interface TSymbol extends TSchema {
	'~kind': 'Symbol';
	type: 'symbol';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
