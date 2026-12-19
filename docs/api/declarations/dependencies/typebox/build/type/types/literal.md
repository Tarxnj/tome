# typebox/build/type/types/literal.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/literal.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsLiteral`

Kind: function.

```ts
export declare function IsLiteral(value: unknown): value is TLiteral;
```

## Symbol `Literal`

Kind: function.

```ts
export declare function Literal<Value extends TLiteralValue>(value: Value, options?: TSchemaOptions): TLiteral<Value>;
```

## Symbol `TLiteral`

Kind: interface.

```ts
export interface TLiteral<Value extends TLiteralValue = TLiteralValue> extends TSchema {
	'~kind': 'Literal';
	type: TLiteralTypeName<Value>;
	const: Value;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `const` | Included above |

## Symbol `TLiteralValue`

Kind: type.

```ts
export type TLiteralValue = string | number | boolean | bigint;
```
