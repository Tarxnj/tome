# typebox/build/type/types/this.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/this.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsThis`

Kind: function.

```ts
export declare function IsThis(value: unknown): value is TThis;
```

## Symbol `TThis`

Kind: interface.

```ts
export interface TThis extends TSchema {
	'~kind': 'This';
	$ref: '#';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `$ref` | Included above |

## Symbol `This`

Kind: function.

```ts
export declare function This(options?: TSchemaOptions): TThis;
```
