# typebox/build/type/types/enum.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/enum.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Enum`

Kind: function.

```ts
export declare function Enum<Values extends TEnumValue[]>(values: readonly [...Values], options?: TSchemaOptions): TEnum<Values>;

export declare function Enum<Enum extends TTypeScriptEnumLike>(value: Enum, options?: TSchemaOptions): TEnum<TTypeScriptEnumToEnumValues<Enum>>;
```

## Symbol `IsEnum`

Kind: function.

```ts
export declare function IsEnum(value: unknown): value is TEnum;
```

## Symbol `IsEnumValue`

Kind: function.

```ts
export declare function IsEnumValue(value: unknown): value is TEnumValue;
```

## Symbol `TEnum`

Kind: interface.

```ts
export interface TEnum<Values extends TEnumValue[] = TEnumValue[]> extends TSchema {
	'~kind': 'Enum';
	enum: Values;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `enum` | Included above |

## Symbol `TEnumValue`

Kind: type.

```ts
export type TEnumValue = string | number;
```
