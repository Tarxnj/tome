# typebox/build/type/action/readonly_object.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/action/readonly_object.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `ReadonlyObject`

Kind: function.

```ts
export declare function ReadonlyObject<Type extends TSchema>(type: Type, options?: TSchemaOptions): TReadonlyObject<Type>;
```

## Symbol `ReadonlyType`

Kind: value.

```ts
declare const ReadonlyType: typeof ReadonlyObject;
```

## Symbol `TReadonlyObject`

Kind: type.

```ts
export type TReadonlyObject<Type extends TSchema> = (TReadonlyObjectAction<Type>);
```

## Symbol `TReadonlyObjectDeferred`

Kind: type.

```ts
export type TReadonlyObjectDeferred<Type extends TSchema> = (TDeferred<'ReadonlyObject', [Type]>);
```
