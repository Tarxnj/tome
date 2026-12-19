# typebox/build/type/types/never.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/never.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsNever`

Kind: function.

```ts
export declare function IsNever(value: unknown): value is TNever;
```

## Symbol `Never`

Kind: function.

```ts
export declare function Never(options?: TSchemaOptions): TNever;
```

## Symbol `TNever`

Kind: interface.

```ts
export interface TNever extends TSchema {
	'~kind': 'Never';
	not: {};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `not` | Included above |
