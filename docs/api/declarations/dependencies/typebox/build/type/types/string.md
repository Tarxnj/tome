# typebox/build/type/types/string.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/string.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsString`

Kind: function.

```ts
export declare function IsString(value: unknown): value is TString;
```

## Symbol `String`

Kind: function.

```ts
export declare function String(options?: TStringOptions): TString;
```

## Symbol `TString`

Kind: interface.

```ts
export interface TString extends TSchema {
	'~kind': 'String';
	type: 'string';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
