# typebox/build/type/types/integer.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/integer.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Integer`

Kind: function.

```ts
export declare function Integer(options?: TNumberOptions): TInteger;
```

## Symbol `IsInteger`

Kind: function.

```ts
export declare function IsInteger(value: unknown): value is TInteger;
```

## Symbol `TInteger`

Kind: interface.

```ts
export interface TInteger extends TSchema {
	'~kind': 'Integer';
	type: 'integer';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
