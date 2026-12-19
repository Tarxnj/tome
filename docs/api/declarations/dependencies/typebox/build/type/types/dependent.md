# typebox/build/type/types/dependent.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/dependent.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Dependent`

Kind: function.

```ts
export declare function Dependent<If extends TSchema, Then extends TSchema, Else extends TSchema>(if_: If, then_: Then, else_: Else, options?: TSchemaOptions): TDependent<If, Then, Else>;
```

## Symbol `IsDependent`

Kind: function.

```ts
export declare function IsDependent(value: unknown): value is TDependent;
```

## Symbol `TDependent`

Kind: interface.

```ts
export interface TDependent<If extends TSchema = TSchema, Then extends TSchema = TSchema, Else extends TSchema = TSchema> extends TSchema {
	'~kind': 'Dependent';
	if: If;
	then: Then;
	else: Else;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `if` | Included above |
| `then` | Included above |
| `else` | Included above |
