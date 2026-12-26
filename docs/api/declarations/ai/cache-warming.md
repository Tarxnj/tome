# packages/ai/src/cache-warming.ts

[API index](../../README.md)

Source: [`packages/ai/src/cache-warming.ts`](../../../../packages/ai/src/cache-warming.ts).

## Symbol `CACHE_WARMING_IDLE_CONTINUATION_PROBABILITY`

Kind: value.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L21).

```ts
declare const CACHE_WARMING_IDLE_CONTINUATION_PROBABILITY = 0.15;
```

## Symbol `CACHE_WARMING_MAX_AGE_MS`

Kind: value.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L18).

```ts
declare const CACHE_WARMING_MAX_AGE_MS = 3600000;
```

## Symbol `CACHE_WARMING_MAX_IDLE_AGE_MS`

Kind: value.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L19).

```ts
declare const CACHE_WARMING_MAX_IDLE_AGE_MS = 1800000;
```

## Symbol `CACHE_WARMING_MINIMUM_EXPECTED_SAVINGS`

Kind: value.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L20).

```ts
declare const CACHE_WARMING_MINIMUM_EXPECTED_SAVINGS = 0.05;
```

## Symbol `CacheWarmingAction`

Kind: type.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L5).

```ts
export type CacheWarmingAction = "warm" | "stop";
```

## Symbol `CacheWarmingDecision`

Kind: interface.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L8).

```ts
export interface CacheWarmingDecision {
	phase: CacheWarmingPhase;
	warmCost: number;
	missCost: number;
	continuationProbability: number;
	expectedSavings: number;
	economicsAvailable: boolean;
	action: CacheWarmingAction;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `phase` | [Source](../../../../packages/ai/src/cache-warming.ts#L9) |
| `warmCost` | [Source](../../../../packages/ai/src/cache-warming.ts#L10) |
| `missCost` | [Source](../../../../packages/ai/src/cache-warming.ts#L11) |
| `continuationProbability` | [Source](../../../../packages/ai/src/cache-warming.ts#L12) |
| `expectedSavings` | [Source](../../../../packages/ai/src/cache-warming.ts#L13) |
| `economicsAvailable` | [Source](../../../../packages/ai/src/cache-warming.ts#L14) |
| `action` | [Source](../../../../packages/ai/src/cache-warming.ts#L15) |

Referenced declarations: [`CacheWarmingAction`](cache-warming.md#symbol-cachewarmingaction), [`CacheWarmingPhase`](cache-warming.md#symbol-cachewarmingphase).

## Symbol `CacheWarmingPhase`

Kind: type.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L6).

```ts
export type CacheWarmingPhase = "streaming" | "idle";
```

## Symbol `evaluateCacheWarming`

Kind: function.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L48).

```ts
export declare function evaluateCacheWarming(model: Model<Api>, promptTokens: number, phase: CacheWarmingPhase): CacheWarmingDecision;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`CacheWarmingDecision`](cache-warming.md#symbol-cachewarmingdecision), [`CacheWarmingPhase`](cache-warming.md#symbol-cachewarmingphase), [`Model`](model-types.md#symbol-model).

## Symbol `getCacheWarmingDelayMs`

Kind: function.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L32).

```ts
export declare function getCacheWarmingDelayMs(ttlMs: number): number | undefined;
```

## Symbol `getCacheWarmingRequestOptions`

Kind: function.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L44).

```ts
export declare function getCacheWarmingRequestOptions<T extends SimpleStreamOptions>(options: T, signal: AbortSignal): T;
```

Referenced declarations: [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).

## Symbol `getPromptCacheTtlMs`

Kind: function.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L23).

```ts
export declare function getPromptCacheTtlMs(model: Model<Api>, options: SimpleStreamOptions | undefined): number | undefined;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).

## Symbol `isCacheWarmingReplayable`

Kind: function.

[Source declaration](../../../../packages/ai/src/cache-warming.ts#L38).

```ts
export declare function isCacheWarmingReplayable(model: Model<Api>, options: SimpleStreamOptions | undefined): boolean;
```

Referenced declarations: [`Api`](model-types.md#symbol-api), [`Model`](model-types.md#symbol-model), [`SimpleStreamOptions`](provider-options.md#symbol-simplestreamoptions).
