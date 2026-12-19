# packages/core/src/engine/engine-factory.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/engine-factory.ts`](../../../../../packages/core/src/engine/engine-factory.ts).

## Symbol `EngineFactory`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/engine-factory.ts#L4).

```ts
export type EngineFactory<Options = void, Engine extends DurableEngine = DurableEngine> = {
	readonly name: string;
	readonly create: (options: Options) => Engine | Promise<Engine>;
};
```

Referenced declarations: [`DurableEngine`](durable-engine.md#symbol-durableengine).

## Symbol `defineEngineFactory`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/engine-factory.ts#L10).

```ts
export declare function defineEngineFactory<Options = void, Engine extends DurableEngine = DurableEngine>(factory: EngineFactory<Options, Engine>): EngineFactory<Options, Engine>;
```

Referenced declarations: [`DurableEngine`](durable-engine.md#symbol-durableengine), [`EngineFactory`](engine-factory.md#symbol-enginefactory).
