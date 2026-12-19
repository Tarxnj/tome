# typebox/build/type/types/rest.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/rest.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsRest`

Kind: function.

```ts
export declare function IsRest(value: unknown): value is TRest;
```

## Symbol `Rest`

Kind: function.

```ts
export declare function Rest<Type extends TSchema>(type: Type): TRest<Type>;
```

## Symbol `TRest`

Kind: interface.

```ts
export interface TRest<Type extends TSchema = TSchema> extends TSchema {
	'~kind': 'Rest';
	type: 'rest';
	items: Type;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `items` | Included above |
