# typebox/build/type/action/module.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/module.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Module`

Kind: function.

```ts
export declare function Module<Declarations extends TProperties>(declarations: Declarations, options?: TSchemaOptions): TModule<Declarations>;
```

## Symbol `TModule`

Kind: type.

```ts
export type TModule<Declarations extends TProperties> = (TModuleInstantiate<{}, TState<[], []>, Declarations>);
```

## Symbol `TModuleDeferred`

Kind: type.

```ts
export type TModuleDeferred<Declarations extends TProperties> = (TDeferred<'Module', [Declarations]>);
```
