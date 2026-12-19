# typebox/build/type/types/undefined.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/undefined.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsUndefined`

Kind: function.

```ts
export declare function IsUndefined(value: unknown): value is TUndefined;
```

## Symbol `TUndefined`

Kind: interface.

```ts
export interface TUndefined extends TSchema {
	'~kind': 'Undefined';
	type: 'undefined';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |

## Symbol `Undefined`

Kind: function.

```ts
export declare function Undefined(options?: TSchemaOptions): TUndefined;
```
