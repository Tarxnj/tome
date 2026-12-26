# typebox/build/type/extends/result.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/extends/result.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `ExtendsFalse`

Kind: function.

```ts
export declare function ExtendsFalse(): TExtendsFalse;
```

## Symbol `ExtendsResult`

Kind: namespace.

| Export | Declaration |
| --- | --- |
| `ExtendsFalse` | [`ExtendsFalse`](result.md#symbol-extendsfalse) |
| `ExtendsTrue` | [`ExtendsTrue`](result.md#symbol-extendstrue) |
| `ExtendsUnion` | [`ExtendsUnion`](result.md#symbol-extendsunion) |
| `IsExtendsFalse` | [`IsExtendsFalse`](result.md#symbol-isextendsfalse) |
| `IsExtendsTrue` | [`IsExtendsTrue`](result.md#symbol-isextendstrue) |
| `IsExtendsTrueLike` | [`IsExtendsTrueLike`](result.md#symbol-isextendstruelike) |
| `IsExtendsUnion` | [`IsExtendsUnion`](result.md#symbol-isextendsunion) |
| `Match` | [`Match`](result.md#symbol-match) |
| `MatchFalse` | [`MatchFalse`](result.md#symbol-matchfalse) |
| `MatchTrueLike` | [`MatchTrueLike`](result.md#symbol-matchtruelike) |
| `TExtendsFalse` | [`TExtendsFalse`](result.md#symbol-textendsfalse) |
| `TExtendsTrue` | [`TExtendsTrue`](result.md#symbol-textendstrue) |
| `TExtendsTrueLike` | [`TExtendsTrueLike`](result.md#symbol-textendstruelike) |
| `TExtendsUnion` | [`TExtendsUnion`](result.md#symbol-textendsunion) |
| `TResult` | [`TResult`](result.md#symbol-tresult) |

## Symbol `ExtendsTrue`

Kind: function.

```ts
export declare function ExtendsTrue<Inferred extends TProperties>(inferred: TProperties): TExtendsTrue<Inferred>;
```

## Symbol `ExtendsUnion`

Kind: function.

```ts
export declare function ExtendsUnion<Inferred extends TProperties>(inferred: TProperties): TExtendsUnion<Inferred>;
```

## Symbol `IsExtendsFalse`

Kind: function.

```ts
export declare function IsExtendsFalse(value: unknown): value is TExtendsFalse;
```

## Symbol `IsExtendsTrue`

Kind: function.

```ts
export declare function IsExtendsTrue(value: unknown): value is TExtendsTrue;
```

## Symbol `IsExtendsTrueLike`

Kind: function.

```ts
export declare function IsExtendsTrueLike(value: unknown): value is TExtendsTrueLike;
```

## Symbol `IsExtendsUnion`

Kind: function.

```ts
export declare function IsExtendsUnion(value: unknown): value is TExtendsUnion;
```

## Symbol `Match`

Kind: function.

```ts
export declare function Match(result: TResult, true_: MatchTrueLike, false_: MatchFalse): unknown;
```

## Symbol `MatchFalse`

Kind: type.

```ts
export type MatchFalse = () => unknown;
```

## Symbol `MatchTrueLike`

Kind: type.

```ts
export type MatchTrueLike = (inferred: TProperties) => unknown;
```

## Symbol `TExtendsFalse`

Kind: interface.

```ts
export interface TExtendsFalse {
	type: 'ExtendsFalse';
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | Included above |

## Symbol `TExtendsTrue`

Kind: interface.

```ts
export interface TExtendsTrue<Inferred extends TProperties = TProperties> {
	'~kind': 'ExtendsTrue';
	inferred: Inferred;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `inferred` | Included above |

## Symbol `TExtendsTrueLike`

Kind: type.

```ts
export type TExtendsTrueLike<Inferred extends TProperties = TProperties> = TExtendsUnion<Inferred> | TExtendsTrue<Inferred>;
```

## Symbol `TExtendsUnion`

Kind: interface.

```ts
export interface TExtendsUnion<Inferred extends TProperties = TProperties> {
	'~kind': 'ExtendsUnion';
	inferred: Inferred;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `'~kind'` | Included above |
| `inferred` | Included above |

## Symbol `TResult`

Kind: type.

```ts
export type TResult = TExtendsUnion | TExtendsTrue | TExtendsFalse;
```
