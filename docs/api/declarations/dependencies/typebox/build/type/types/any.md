# typebox/build/type/types/any.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/any.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Any`

Kind: function.

```ts
export declare function Any(options?: TSchemaOptions): TAny;
```

## Symbol `IsAny`

Kind: function.

```ts
export declare function IsAny(value: unknown): value is TAny;
```

## Symbol `TAny`

Kind: interface.

```ts
export interface TAny extends TSchema {
	'~kind': 'Any';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
