# typebox/build/type/action/uppercase.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/uppercase.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `TUppercase`

Kind: type.

```ts
export type TUppercase<Type extends TSchema> = (TUppercaseAction<Type>);
```

## Symbol `TUppercaseDeferred`

Kind: type.

```ts
export type TUppercaseDeferred<Type extends TSchema> = (TDeferred<'Uppercase', [Type]>);
```

## Symbol `Uppercase`

Kind: function.

```ts
export declare function Uppercase<Type extends TSchema>(type: Type, options?: TSchemaOptions): TUppercase<Type>;
```
