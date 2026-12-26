# typebox/build/type/action/interface.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/interface.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Interface`

Kind: function.

```ts
export declare function Interface<Heritage extends TSchema[], Properties extends TProperties>(heritage: [...Heritage], properties: Properties, options?: TSchemaOptions): TInterface<Heritage, Properties>;
```

## Symbol `TInterface`

Kind: type.

```ts
export type TInterface<Heritage extends TSchema[], Properties extends TProperties> = (TInterfaceAction<Heritage, Properties>);
```

## Symbol `TInterfaceDeferred`

Kind: type.

```ts
export type TInterfaceDeferred<Heritage extends TSchema[] = TSchema[], Properties extends TProperties = TProperties> = (TDeferred<'Interface', [Heritage, Properties]>);
```
