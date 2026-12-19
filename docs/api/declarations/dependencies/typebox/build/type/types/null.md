# typebox/build/type/types/null.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/null.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsNull`

Kind: function.

```ts
export declare function IsNull(value: unknown): value is TNull;
```

## Symbol `Null`

Kind: function.

```ts
export declare function Null(options?: TSchemaOptions): TNull;
```

## Symbol `TNull`

Kind: interface.

```ts
export interface TNull extends TSchema {
	'~kind': 'Null';
	type: 'null';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
