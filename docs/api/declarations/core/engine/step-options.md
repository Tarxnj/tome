# packages/core/src/engine/step-options.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/step-options.ts`](../../../../../packages/core/src/engine/step-options.ts).

## Symbol `resolveDefaultStepTimeout`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L4).

```ts
export declare function resolveDefaultStepTimeout(timeoutMs?: number): number;
```

## Symbol `resolveStepOptions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/step-options.ts#L11).

```ts
export declare function resolveStepOptions(stepKey: string, options?: StepOptions): {
	maxAttempts: number;
	backoffCoefficient: number;
	delayMs(attempt: number): number;
};
```

Referenced declarations: [`StepOptions`](durable-engine.md#symbol-stepoptions).
