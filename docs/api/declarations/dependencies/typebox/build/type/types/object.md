# typebox/build/type/types/object.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/object.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsObject`

Kind: function.

```ts
export declare function IsObject(value: unknown): value is TObject;
```

## Symbol `TObject`

Kind: interface.

```ts
export interface TObject<Properties extends TProperties = TProperties> extends TSchema {
	'~kind': 'Object';
	type: 'object';
	properties: Properties;
	required: TRequiredArray<Properties>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `properties` | Included above |
| `required` | Included above |

## Symbol `_Object_`

Kind: function.

```ts
export declare function _Object_<Properties extends TProperties>(properties: Properties, options?: TObjectOptions): TObject<Properties>;
```
