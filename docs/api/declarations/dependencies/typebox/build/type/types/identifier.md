# typebox/build/type/types/identifier.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/identifier.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Identifier`

Kind: function.

```ts
export declare function Identifier<Name extends string>(name: Name): TIdentifier<Name>;
```

## Symbol `IsIdentifier`

Kind: function.

```ts
export declare function IsIdentifier(value: unknown): value is TIdentifier;
```

## Symbol `TIdentifier`

Kind: interface.

```ts
export interface TIdentifier<Name extends string = string> extends TSchema {
	'~kind': 'Identifier';
	type: 'identifier';
	name: Name;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `name` | Included above |
