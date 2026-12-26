# packages/agent/src/engine/signal-definitions.ts

[API index](../../../README.md)

Source: [`packages/agent/src/engine/signal-definitions.ts`](../../../../../packages/agent/src/engine/signal-definitions.ts).

## Symbol `SignalDefinition`

Kind: type.

[Source declaration](../../../../../packages/agent/src/engine/signal-definitions.ts#L13).

```ts
export type SignalDefinition<T extends EngineJsonValue = EngineJsonValue> = SignalValidator<T> & {
	readonly schema: TSchema;
	readonly version: number;
	/** Bind an exact, nonblank key to this signal and its payload type. */
	key(key: string): SignalSubscription<T>;
	check(value: unknown): value is T;
};
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`SignalSubscription`](../../core/engine/durable-engine.md#symbol-signalsubscription), [`SignalValidator`](../../core/engine/signal-validation.md#symbol-signalvalidator).

## Symbol `defineSignal`

Kind: function.

[Source declaration](../../../../../packages/agent/src/engine/signal-definitions.ts#L22).

```ts
export declare function defineSignal<Schema extends TSchema>(options: {
	readonly name: string;
	readonly schema: Schema;
	readonly version?: number;
}): SignalDefinition<Static<Schema> & EngineJsonValue>;
```

Referenced declarations: [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`SignalDefinition`](signal-definitions.md#symbol-signaldefinition).
