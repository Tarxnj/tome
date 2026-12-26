# typebox/build/type/types/boolean.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/boolean.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Boolean`

Kind: function.

```ts
export declare function Boolean(options?: TSchemaOptions): TBoolean;
```

## Symbol `IsBoolean`

Kind: function.

```ts
export declare function IsBoolean(value: unknown): value is TBoolean;
```

## Symbol `TBoolean`

Kind: interface.

```ts
export interface TBoolean extends TSchema {
	'~kind': 'Boolean';
	type: 'boolean';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
