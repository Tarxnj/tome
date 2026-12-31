# packages/core/src/engine/checkpoint-warning.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/checkpoint-warning.ts`](../../../../../packages/core/src/engine/checkpoint-warning.ts).

## Symbol `CheckpointWarning`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-warning.ts#L5).

```ts
export type CheckpointWarning = {
	readonly firstStep: number;
	readonly lastStep: number;
};
```

## Symbol `checkpointWarning`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-warning.ts#L9).

```ts
export declare function checkpointWarning(history: readonly EngineJournalEntry[]): CheckpointWarning | undefined;
```

Referenced declarations: [`CheckpointWarning`](checkpoint-warning.md#symbol-checkpointwarning), [`EngineJournalEntry`](persisted-records.md#symbol-enginejournalentry).

## Symbol `checkpointWarningWindow`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-warning.ts#L6).

```ts
declare const checkpointWarningWindow = 4;
```
