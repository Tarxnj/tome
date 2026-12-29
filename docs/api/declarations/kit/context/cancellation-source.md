# packages/kit/src/context/cancellation-source.ts

[API index](../../../README.md)

Source: [`packages/kit/src/context/cancellation-source.ts`](../../../../../packages/kit/src/context/cancellation-source.ts).

## Symbol `cancellationSource`

Kind: function.

[Source declaration](../../../../../packages/kit/src/context/cancellation-source.ts#L10).

```ts
export declare function cancellationSource(signal: AbortSignal): AbortSignal;
```

## Symbol `forwardAbort`

Kind: function.

[Source declaration](../../../../../packages/kit/src/context/cancellation-source.ts#L3).

```ts
export declare function forwardAbort(target: AbortController, source: AbortSignal): void;
```
