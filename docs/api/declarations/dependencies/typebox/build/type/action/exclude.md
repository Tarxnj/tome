# typebox/build/type/action/exclude.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/exclude.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Exclude`

Kind: function.

```ts
export declare function Exclude<Left extends TSchema, Right extends TSchema>(left: Left, right: Right, options?: TSchemaOptions): TExclude<Left, Right>;
```

## Symbol `TExclude`

Kind: type.

```ts
export type TExclude<Left extends TSchema, Right extends TSchema> = (TExcludeAction<Left, Right>);
```

## Symbol `TExcludeDeferred`

Kind: type.

```ts
export type TExcludeDeferred<Left extends TSchema, Right extends TSchema> = (TDeferred<'Exclude', [Left, Right]>);
```
