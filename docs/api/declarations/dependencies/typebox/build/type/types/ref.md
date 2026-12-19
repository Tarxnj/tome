# typebox/build/type/types/ref.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/ref.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsRef`

Kind: function.

```ts
export declare function IsRef(value: unknown): value is TRef;
```

## Symbol `Ref`

Kind: function.

```ts
export declare function Ref<Ref extends string>(ref: Ref, options?: TSchemaOptions): TRef<Ref>;
```

## Symbol `TRef`

Kind: interface.

```ts
export interface TRef<Ref extends string = string> extends TSchema {
	'~kind': 'Ref';
	$ref: Ref;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `$ref` | Included above |
