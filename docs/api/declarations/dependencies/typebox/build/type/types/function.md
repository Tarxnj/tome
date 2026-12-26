# typebox/build/type/types/function.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/function.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsFunction`

Kind: function.

```ts
export declare function IsFunction(value: unknown): value is TFunction;
```

## Symbol `TFunction`

Kind: interface.

```ts
export interface TFunction<Parameters extends TSchema[] = TSchema[], ReturnType extends TSchema = TSchema> extends TSchema {
	'~kind': 'Function';
	type: 'function';
	parameters: Parameters;
	returnType: ReturnType;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `parameters` | Included above |
| `returnType` | Included above |

## Symbol `_Function_`

Kind: function.

```ts
export declare function _Function_<Parameters extends TSchema[], ReturnType extends TSchema>(parameters: [...Parameters], returnType: ReturnType, options?: TSchemaOptions): TFunction<Parameters, ReturnType>;
```
