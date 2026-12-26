# packages/environments/src/conformance/assertions.ts

[API index](../../../README.md)

Source: [`packages/environments/src/conformance/assertions.ts`](../../../../../packages/environments/src/conformance/assertions.ts).

## Symbol `ExpectLike`

Kind: type.

[Source declaration](../../../../../packages/environments/src/conformance/assertions.ts#L3).

```ts
export type ExpectLike = (actual: unknown, message?: string) => Match;
```

Referenced declarations: [`Match`](assertions.md#symbol-match).

## Symbol `Match`

Kind: type.

[Source declaration](../../../../../packages/environments/src/conformance/assertions.ts#L4).

```ts
type Match = {
	toBe(value: unknown): unknown;
	toBeGreaterThan(value: number): unknown;
	toEqual(value: unknown): unknown;
	toMatchObject(value: unknown): unknown;
	toBeTruthy(): unknown;
	readonly rejects: {
		toThrow(value?: string | RegExp): unknown;
	};
};
```

## Symbol `createExpectAssertions`

Kind: function.

[Source declaration](../../../../../packages/environments/src/conformance/assertions.ts#L12).

```ts
export declare function createExpectAssertions(expect: ExpectLike): EnvConformanceAssertions;
```

Referenced declarations: [`EnvConformanceAssertions`](contract.md#symbol-envconformanceassertions), [`ExpectLike`](assertions.md#symbol-expectlike).
