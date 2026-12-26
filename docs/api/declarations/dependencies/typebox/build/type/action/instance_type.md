# typebox/build/type/action/instance_type.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/instance_type.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `InstanceType`

Kind: function.

```ts
export declare function InstanceType<Type extends TSchema>(type: Type, options?: TSchemaOptions): TInstanceType<Type>;
```

## Symbol `TInstanceType`

Kind: type.

```ts
export type TInstanceType<Type extends TSchema> = (TInstanceTypeAction<Type>);
```

## Symbol `TInstanceTypeDeferred`

Kind: type.

```ts
export type TInstanceTypeDeferred<Type extends TSchema> = (TDeferred<'InstanceType', [Type]>);
```
