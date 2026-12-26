# packages/core/src/engine/terminal.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/terminal.ts`](../../../../../packages/core/src/engine/terminal.ts).

## Symbol `prepareMemoryStart`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/terminal.ts#L4).

```ts
export declare function prepareMemoryStart(participants: readonly RunTerminalParticipant[], transition: RunStartTransition, applicationScope?: ApplicationTransactionScope): Promise<() => void>;
```

Referenced declarations: [`ApplicationTransactionScope`](transactions.md#symbol-applicationtransactionscope), [`RunStartTransition`](durable-engine.md#symbol-runstarttransition), [`RunTerminalParticipant`](durable-engine.md#symbol-runterminalparticipant).

## Symbol `prepareMemoryTerminal`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/terminal.ts#L22).

```ts
export declare function prepareMemoryTerminal(participants: readonly RunTerminalParticipant[], transition: RunTerminalTransition): Promise<() => void>;
```

Referenced declarations: [`RunTerminalParticipant`](durable-engine.md#symbol-runterminalparticipant), [`RunTerminalTransition`](durable-engine.md#symbol-runterminaltransition).
