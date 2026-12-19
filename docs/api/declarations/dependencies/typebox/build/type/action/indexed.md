# typebox/build/type/action/indexed.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/indexed.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Index`

Kind: function.

```ts
export declare function Index<Type extends TSchema, Indexer extends PropertyKey[]>(type: Type, indexer: readonly [...Indexer], options?: TSchemaOptions): TIndex<Type, TKeysToIndexer<Indexer>>;

export declare function Index<Type extends TSchema, Indexer extends TSchema>(type: Type, indexer: Indexer, options?: TSchemaOptions): TIndex<Type, Indexer>;
```

## Symbol `TIndex`

Kind: type.

```ts
export type TIndex<Type extends TSchema, Indexer extends TSchema> = (TIndexAction<Type, Indexer>);
```

## Symbol `TIndexDeferred`

Kind: type.

```ts
export type TIndexDeferred<Type extends TSchema, Indexer extends TSchema> = (TDeferred<'Index', [Type, Indexer]>);
```
