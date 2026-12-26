# typebox/build/type/types/void.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/void.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsVoid`

Kind: function.

```ts
export declare function IsVoid(value: unknown): value is TVoid;
```

## Symbol `TVoid`

Kind: interface.

```ts
export interface TVoid extends TSchema {
	'~kind': 'Void';
	type: 'void';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |

## Symbol `Void`

Kind: function.

```ts
export declare function Void(options?: TSchemaOptions): TVoid;
```
