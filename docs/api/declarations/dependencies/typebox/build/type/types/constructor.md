# typebox/build/type/types/constructor.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/constructor.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Constructor`

Kind: function.

```ts
export declare function Constructor<Parameters extends TSchema[], InstanceType extends TSchema>(parameters: [...Parameters], instanceType: InstanceType, options?: TSchemaOptions): TConstructor<Parameters, InstanceType>;
```

## Symbol `IsConstructor`

Kind: function.

```ts
export declare function IsConstructor(value: unknown): value is TConstructor;
```

## Symbol `TConstructor`

Kind: interface.

```ts
export interface TConstructor<Parameters extends TSchema[] = TSchema[], InstanceType extends TSchema = TSchema> extends TSchema {
	'~kind': 'Constructor';
	type: 'constructor';
	parameters: Parameters;
	instanceType: InstanceType;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `type` | Included above |
| `parameters` | Included above |
| `instanceType` | Included above |
