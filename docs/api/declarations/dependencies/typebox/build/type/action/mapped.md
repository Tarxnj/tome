# typebox/build/type/action/mapped.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/mapped.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Mapped`

Kind: function.

```ts
export declare function Mapped<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema>(identifier: Identifier, type: Type, as: As, property: Property, options?: TSchemaOptions): TMapped<Identifier, Type, As, Property>;
```

## Symbol `TMapped`

Kind: type.

```ts
export type TMapped<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema> = (TMappedAction<{}, TState<[], []>, Identifier, Type, As, Property>);
```

## Symbol `TMappedDeferred`

Kind: type.

```ts
export type TMappedDeferred<Identifier extends TIdentifier, Type extends TSchema, As extends TSchema, Property extends TSchema> = (TDeferred<'Mapped', [Identifier, Type, As, Property]>);
```
