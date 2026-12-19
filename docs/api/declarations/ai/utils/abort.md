# packages/ai/src/utils/abort.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/abort.ts`](../../../../../packages/ai/src/utils/abort.ts).

## Symbol `operationSignal`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/abort.ts#L1).

```ts
export declare function operationSignal(signal?: AbortSignal): AbortSignal;
```

## Symbol `raceWithAbortSignal`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/abort.ts#L10).

```ts
export declare function raceWithAbortSignal<T>(operation: Promise<T>, signal: AbortSignal): Promise<T>;
```
