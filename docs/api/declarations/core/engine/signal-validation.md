# packages/core/src/engine/signal-validation.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/signal-validation.ts`](../../../../../packages/core/src/engine/signal-validation.ts).

## Symbol `SignalValidationError`

Kind: class.

[Source declaration](../../../../../packages/core/src/engine/signal-validation.ts#L12).

```ts
export declare class SignalValidationError extends TypeError {
	readonly signal: string;
	readonly key?: string;
	readonly runId?: string;
	constructor(message: string, options: {
		readonly signal: string;
		readonly key?: string;
		readonly runId?: string;
	});
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/core/src/engine/signal-validation.ts#L13) |
| `key` | [Source](../../../../../packages/core/src/engine/signal-validation.ts#L14) |
| `runId` | [Source](../../../../../packages/core/src/engine/signal-validation.ts#L15) |
| `constructor` | [Source](../../../../../packages/core/src/engine/signal-validation.ts#L16) |

## Symbol `SignalValidator`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/signal-validation.ts#L5).

```ts
export type SignalValidator<T extends EngineJsonValue = EngineJsonValue> = {
	readonly name: string;
	readonly version?: number;
	parse(value: unknown): T;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `prepareSignal`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/signal-validation.ts#L44).

```ts
export declare function prepareSignal(options: SendSignalOptions, validators: readonly SignalValidator[] | undefined, declarations: string | null, copy: (payload: EngineJsonValue) => EngineJsonValue): {
	payload: EngineJsonValue;
	validated: 0 | 1;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SendSignalOptions`](durable-engine.md#symbol-sendsignaloptions), [`SignalValidator`](signal-validation.md#symbol-signalvalidator).
