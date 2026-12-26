# typebox/build/type/types/properties.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/properties.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `TProperties`

Kind: interface.

```ts
export interface TProperties extends TSchema {
	[key: PropertyKey]: TSchema;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `[key: PropertyKey]: TSchema;` | Included above |

## Symbol `TRequiredArray`

Kind: type.

```ts
export type TRequiredArray<Properties extends TProperties, RequiredProperties extends TProperties = {
	[Key in keyof Properties as Properties[Key] extends TOptional<Properties[Key]> ? never : Key]: Properties[Key];
}, RequiredKeys extends string[] = TUnionToTuple<Extract<keyof RequiredProperties, string>>, Result extends string[] | undefined = RequiredKeys extends [] ? undefined : RequiredKeys> = Result;
```
