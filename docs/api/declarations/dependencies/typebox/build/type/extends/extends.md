# typebox/build/type/extends/extends.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/extends/extends.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `Extends`

Kind: function.

```ts
export declare function Extends<Inferred extends TProperties, Left extends TSchema, Right extends TSchema>(inferred: Inferred, left: Left, right: Right): TExtends<Inferred, Left, Right>;
```

## Symbol `TExtends`

Kind: type.

```ts
export type TExtends<Inferred extends TProperties, Left extends TSchema, Right extends TSchema, CanonicalLeft extends TSchema = TCanonical<Left>, CanonicalRight extends TSchema = TCanonical<Right>> = TExtendsLeft<Inferred, CanonicalLeft, CanonicalRight>;
```
