# packages/agent/src/agents/tool-suspension.ts

[API index](../../../README.md)

Source: [`packages/agent/src/agents/tool-suspension.ts`](../../../../../packages/agent/src/agents/tool-suspension.ts).

## Symbol `ParkCarrier`

Kind: type.

[Source declaration](../../../../../packages/agent/src/agents/tool-suspension.ts#L13).

```ts
export type ParkCarrier = {
	readonly [parkOrigins]?: Set<ToolPark<unknown>>;
};
```

Referenced declarations: [`ToolPark`](../tools/tool-execution.md#symbol-toolpark), [`parkOrigins`](tool-suspension.md#symbol-parkorigins).

## Symbol `invalidPark`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/tool-suspension.ts#L37).

```ts
export declare function invalidPark(tool: ToolRegistration, value: ToolPark<unknown>, api: ParkCarrier): string | undefined;
```

Referenced declarations: [`ParkCarrier`](tool-suspension.md#symbol-parkcarrier), [`ToolPark`](../tools/tool-execution.md#symbol-toolpark), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `isToolPark`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/tool-suspension.ts#L17).

```ts
export declare function isToolPark<D, C, Output>(value: ToolExecutionResult<D, Output> | ToolPark<C>): value is ToolPark<C>;
```

Referenced declarations: [`ToolExecutionResult`](../tools/tool-execution.md#symbol-toolexecutionresult), [`ToolPark`](../tools/tool-execution.md#symbol-toolpark).

## Symbol `parkOrigins`

Kind: value.

[Source declaration](../../../../../packages/agent/src/agents/tool-suspension.ts#L11).

```ts
declare const parkOrigins: unique symbol;
```

## Symbol `wrapExecution`

Kind: function.

[Source declaration](../../../../../packages/agent/src/agents/tool-suspension.ts#L69).

```ts
export declare function wrapExecution<T extends ToolRegistration>(tool: T, wrap: (base: T) => T): T;
```

Referenced declarations: [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
