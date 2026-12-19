# typebox/build/type/types/parameter.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/parameter.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsParameter`

Kind: function.

```ts
export declare function IsParameter(value: unknown): value is TParameter;
```

## Symbol `Parameter`

Kind: function.

```ts
export declare function Parameter<Name extends string, Extends extends TSchema, Equals extends TSchema>(name: Name, extends_: Extends, equals: Equals): TParameter<Name, Extends, Equals>;

export declare function Parameter<Name extends string, Extends extends TSchema, Equals extends TSchema>(name: Name, extends_: Extends): TParameter<Name, Extends, Extends>;

export declare function Parameter<Name extends string>(name: Name): TParameter<Name, TUnknown, TUnknown>;
```

## Symbol `TParameter`

Kind: interface.

```ts
export interface TParameter<Name extends string = string, Extends extends TSchema = TSchema, Equals extends TSchema = TSchema> extends TSchema {
	'~kind': 'Parameter';
	name: Name;
	extends: Extends;
	equals: Equals;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `name` | Included above |
| `extends` | Included above |
| `equals` | Included above |
