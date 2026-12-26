# typebox/build/type/action/evaluate.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/evaluate.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Evaluate`

Kind: function.

```ts
export declare function Evaluate<Type extends TSchema>(type: Type, options?: TSchemaOptions): TEvaluate<Type>;
```

## Symbol `TEvaluate`

Kind: type.

```ts
export type TEvaluate<Type extends TSchema> = (TEvaluateAction<Type>);
```

## Symbol `TEvaluateDeferred`

Kind: type.

```ts
export type TEvaluateDeferred<Type extends TSchema> = (TDeferred<'Evaluate', [Type]>);
```
