# packages/ai/src/api/shared/strict-tool-limits.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/strict-tool-limits.ts`](../../../../../../packages/ai/src/api/shared/strict-tool-limits.ts).

## Symbol `hasExceededStrictToolLimits`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/strict-tool-limits.ts#L13).

```ts
export declare function hasExceededStrictToolLimits(sessionId: string | undefined): boolean;
```

## Symbol `isStrictToolLimitErrorMessage`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/strict-tool-limits.ts#L5).

```ts
export declare function isStrictToolLimitErrorMessage(message: string): boolean;
```

## Symbol `markStrictToolLimitsExceeded`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/strict-tool-limits.ts#L17).

```ts
export declare function markStrictToolLimitsExceeded(sessionId: string | undefined): void;
```
