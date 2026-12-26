# typebox/build/type/action/omit.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/omit.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Omit`

Kind: function.

```ts
export declare function Omit<Type extends TSchema, Indexer extends PropertyKey[]>(type: Type, indexer: readonly [...Indexer], options?: TSchemaOptions): TOmit<Type, TKeysToIndexer<Indexer>>;

export declare function Omit<Type extends TSchema, Indexer extends TSchema>(type: Type, indexer: Indexer, options?: TSchemaOptions): TOmit<Type, Indexer>;
```

## Symbol `TOmit`

Kind: type.

```ts
export type TOmit<Type extends TSchema, Indexer extends TSchema> = (TOmitAction<Type, Indexer>);
```

## Symbol `TOmitDeferred`

Kind: type.

```ts
export type TOmitDeferred<Type extends TSchema, Indexer extends TSchema> = (TDeferred<'Omit', [Type, Indexer]>);
```
