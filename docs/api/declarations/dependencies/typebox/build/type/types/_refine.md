# typebox/build/type/types/_refine.d.mts

[API index](../../../../../../README.md)

Dependency declaration: `typebox/build/type/types/_refine.d.mts`. [Dependency license](../../../LICENSE).

## Symbol `IsRefine`

Kind: function.

```ts
export declare function IsRefine(value: unknown): value is TRefine;
```

## Symbol `Refine`

Kind: function.

```ts
export declare function Refine<Type extends TSchema, Value = Static<Type>>(type: Type, check: TRefineCheckCallback<Value>, error: TRefineErrorCallback<Value>): TRefineAdd<Type>;

export declare function Refine<Type extends TSchema, Value = Static<Type>>(type: Type, check: TRefineCheckCallback<Value>): TRefineAdd<Type>;
```

## Symbol `TRefine`

Kind: type.

```ts
export type TRefine<Type extends TSchema = TSchema> = (Type & {
	'~refine': TRefinement<unknown>[];
});
```

## Symbol `TRefineCheckCallback`

Kind: type.

```ts
export type TRefineCheckCallback<Value extends unknown = unknown> = (value: Value) => boolean;
```

## Symbol `TRefineErrorCallback`

Kind: type.

```ts
export type TRefineErrorCallback<Value extends unknown = unknown> = (value: Value) => string;
```

## Symbol `TRefinement`

Kind: interface.

```ts
export interface TRefinement<Value extends unknown = unknown> {
	check: TRefineCheckCallback<Value>;
	error: TRefineErrorCallback<Value>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `check` | Included above |
| `error` | Included above |
