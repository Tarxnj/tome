# typebox/build/type/types/generic.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/generic.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Generic`

Kind: function.

```ts
export declare function Generic<Parameters extends TParameter[], Expression extends TSchema>(parameters: [...Parameters], expression: Expression): TGeneric<Parameters, Expression>;
```

## Symbol `IsGeneric`

Kind: function.

```ts
export declare function IsGeneric(value: unknown): value is TGeneric;
```

## Symbol `TGeneric`

Kind: interface.

```ts
export interface TGeneric<Parameters extends TParameter[] = TParameter[], Expression extends TSchema = TSchema> extends TSchema {
	'~kind': 'Generic';
	type: 'generic';
	parameters: Parameters;
	expression: Expression;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `parameters` | Included above |
| `expression` | Included above |
