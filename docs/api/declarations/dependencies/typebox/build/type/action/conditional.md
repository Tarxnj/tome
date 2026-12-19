# typebox/build/type/action/conditional.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/conditional.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Conditional`

Kind: function.

```ts
export declare function Conditional<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema>(left: Left, right: Right, true_: True, false_: False, options?: TSchemaOptions): TConditional<Left, Right, True, False>;
```

## Symbol `TConditional`

Kind: type.

```ts
export type TConditional<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema> = (TConditionalAction<{}, TState<[], []>, Left, Right, True, False>);
```

## Symbol `TConditionalDeferred`

Kind: type.

```ts
export type TConditionalDeferred<Left extends TSchema, Right extends TSchema, True extends TSchema, False extends TSchema> = (TDeferred<'Conditional', [Left, Right, True, False]>);
```
