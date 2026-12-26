# typebox/build/type/action/pick.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/pick.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Pick`

Kind: function.

```ts
export declare function Pick<Type extends TSchema, Indexer extends PropertyKey[]>(type: Type, indexer: readonly [...Indexer], options?: TSchemaOptions): TPick<Type, TKeysToIndexer<Indexer>>;

export declare function Pick<Type extends TSchema, Indexer extends TSchema>(type: Type, indexer: Indexer, options?: TSchemaOptions): TPick<Type, Indexer>;
```

## Symbol `TPick`

Kind: type.

```ts
export type TPick<Type extends TSchema, Indexer extends TSchema> = (TPickAction<Type, Indexer>);
```

## Symbol `TPickDeferred`

Kind: type.

```ts
export type TPickDeferred<Type extends TSchema, Indexer extends TSchema> = (TDeferred<'Pick', [Type, Indexer]>);
```
