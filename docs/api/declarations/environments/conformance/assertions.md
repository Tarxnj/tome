# packages/environments/src/conformance/assertions.ts

[API index](../../../README.md)

Source: [`packages/environments/src/conformance/assertions.ts`](../../../../../packages/environments/src/conformance/assertions.ts).

## Symbol `ExpectLike`

Kind: type.

[Source declaration](../../../../../packages/environments/src/conformance/assertions.ts#L3).

```ts
export type ExpectLike = (actual: unknown, message?: string) => unknown;
```

## Symbol `createExpectAssertions`

Kind: function.

[Source declaration](../../../../../packages/environments/src/conformance/assertions.ts#L12).

```ts
export declare function createExpectAssertions(expect: ExpectLike): EnvConformanceAssertions;
```

Referenced declarations: [`EnvConformanceAssertions`](contract.md#symbol-envconformanceassertions), [`ExpectLike`](assertions.md#symbol-expectlike).
