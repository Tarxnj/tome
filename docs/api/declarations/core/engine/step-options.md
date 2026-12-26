# packages/core/src/engine/step-options.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/step-options.ts`](../../../../../packages/core/src/engine/step-options.ts).

## Symbol `assertStepMatches`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L6).

```ts
export declare function assertStepMatches(entry: EngineJournalEntry | Pick<EngineJournalEntry, "kind" | "runId" | "activity">, stepKey: string, activityName: string, options?: StepOptions): void;
```

Referenced declarations: [`EngineJournalEntry`](persisted-records.md#symbol-enginejournalentry), [`StepOptions`](durable-engine.md#symbol-stepoptions).

## Symbol `recordStepKey`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L79).

```ts
export declare function recordStepKey(seen: Set<string>, runId: string, key: string): void;
```

## Symbol `resolveDefaultStepTimeout`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L36).

```ts
export declare function resolveDefaultStepTimeout(timeoutMs?: number): number;
```

## Symbol `resolveStepOptions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L47).

```ts
export declare function resolveStepOptions(stepKey: string, options?: StepOptions): {
	timeoutMs: number | undefined;
	heartbeatTimeoutMs: number | undefined;
	maxAttempts: number;
	backoffCoefficient: number;
	delayMs(attempt: number): number;
};
```

Referenced declarations: [`StepOptions`](durable-engine.md#symbol-stepoptions).

## Symbol `resolveWakeAt`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L23).

```ts
export declare function resolveWakeAt(stepKey: string, timestampMs: number, kind?: "sleepUntil" | "waitForSignal"): number;
```
