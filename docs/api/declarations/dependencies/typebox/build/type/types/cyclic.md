# typebox/build/type/types/cyclic.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/cyclic.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Cyclic`

Kind: function.

```ts
export declare function Cyclic<Defs extends TProperties, Ref extends string>($defs: Defs, $ref: Ref, options?: TSchemaOptions): TCyclic<Defs, Ref>;
```

## Symbol `IsCyclic`

Kind: function.

```ts
export declare function IsCyclic(value: unknown): value is TCyclic;
```

## Symbol `TCyclic`

Kind: interface.

```ts
export interface TCyclic<Defs extends TProperties = TProperties, Ref extends string = string> extends TSchema {
	'~kind': 'Cyclic';
	$defs: Defs;
	$ref: Ref;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `$defs` | Included above |
| `$ref` | Included above |
