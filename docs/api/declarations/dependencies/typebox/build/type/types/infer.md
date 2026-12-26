# typebox/build/type/types/infer.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/infer.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Infer`

Kind: function.

```ts
export declare function Infer<Name extends string, Extends extends TSchema>(name: Name, extends_: Extends): TInfer<Name, Extends>;

export declare function Infer<Name extends string>(name: Name): TInfer<Name, TUnknown>;
```

## Symbol `IsInfer`

Kind: function.

```ts
export declare function IsInfer(value: unknown): value is TInfer;
```

## Symbol `TInfer`

Kind: interface.

```ts
export interface TInfer<Name extends string = string, Extends extends TSchema = TSchema> extends TSchema {
	'~kind': 'Infer';
	type: 'infer';
	name: Name;
	extends: Extends;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `name` | Included above |
| `extends` | Included above |
