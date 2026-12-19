# packages/environments/src/result.ts

[API index](../../README.md)

Source: [`packages/environments/src/result.ts`](../../../../packages/environments/src/result.ts).

## Symbol `Result`

Kind: type.

[Source declaration](../../../../packages/environments/src/result.ts#L1).

```ts
export type Result<TValue, TError> = {
	ok: true;
	value: TValue;
} | {
	ok: false;
	error: TError;
};
```

## Symbol `err`

Kind: value.

[Source declaration](../../../../packages/environments/src/result.ts#L3).

```ts
declare const err: <TValue, TError>(error: TError) => Result<TValue, TError>;
```

Referenced declarations: [`Result`](result.md#symbol-result).

## Symbol `getOrThrow`

Kind: function.

[Source declaration](../../../../packages/environments/src/result.ts#L4).

```ts
export declare function getOrThrow<TValue, TError>(result: Result<TValue, TError>): TValue;
```

Referenced declarations: [`Result`](result.md#symbol-result).

## Symbol `getOrUndefined`

Kind: function.

[Source declaration](../../../../packages/environments/src/result.ts#L8).

```ts
export declare function getOrUndefined<TValue extends object, TError>(result: Result<TValue, TError>): TValue | undefined;
```

Referenced declarations: [`Result`](result.md#symbol-result).

## Symbol `ok`

Kind: value.

[Source declaration](../../../../packages/environments/src/result.ts#L2).

```ts
declare const ok: <TValue, TError>(value: TValue) => Result<TValue, TError>;
```

Referenced declarations: [`Result`](result.md#symbol-result).

## Symbol `toError`

Kind: function.

[Source declaration](../../../../packages/environments/src/result.ts#L11).

```ts
export declare function toError(value: unknown): Error;
```
