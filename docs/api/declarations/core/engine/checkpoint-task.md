# packages/core/src/engine/checkpoint-task.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/checkpoint-task.ts`](../../../../../packages/core/src/engine/checkpoint-task.ts).

## Symbol `CheckpointPhase`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L16).

```ts
export type CheckpointPhase = {
	readonly phase: string;
} & {
	readonly [key: string]: EngineJsonValue;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `CheckpointPhaseContext`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L50).

```ts
export type CheckpointPhaseContext<I extends EngineJsonValue, C extends CheckpointPhase> = {
	readonly runId: string;
	readonly stepIndex: number;
	readonly input: I;
	readonly checkpoint: C;
	readonly wake?: CheckpointTaskWake;
	readonly signal: AbortSignal;
	readonly activity: ActivityContext;
};
```

Referenced declarations: [`ActivityContext`](durable-engine.md#symbol-activitycontext), [`CheckpointPhase`](checkpoint-task.md#symbol-checkpointphase), [`CheckpointTaskWake`](checkpoint-task.md#symbol-checkpointtaskwake), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `CheckpointPhaseHandlers`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L61).

```ts
export type CheckpointPhaseHandlers<I extends EngineJsonValue, C extends CheckpointPhase, R extends EngineJsonValue> = {
	readonly [P in C["phase"]]: (context: CheckpointPhaseContext<I, Extract<C, {
		readonly phase: P;
	}>>) => Promise<CheckpointTransition<C, R>>;
};
```

Referenced declarations: [`CheckpointPhase`](checkpoint-task.md#symbol-checkpointphase), [`CheckpointPhaseContext`](checkpoint-task.md#symbol-checkpointphasecontext), [`CheckpointTransition`](checkpoint-task.md#symbol-checkpointtransition), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `CheckpointTaskDefinition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L68).

```ts
export type CheckpointTaskDefinition<I extends EngineJsonValue = EngineJsonValue, C extends CheckpointPhase = CheckpointPhase, R extends EngineJsonValue = EngineJsonValue> = {
	readonly name: string;
	readonly version?: number;
	readonly supervision?: WorkflowDefinition["supervision"];
	readonly signals?: readonly SignalValidator[];
	readonly stepOptions?: StepOptions;
	/** Fail an unmarked running transition that leaves its state unchanged. Defaults to continuing the task. */
	readonly onNoProgress?: "continue" | "fail";
	initial(input: I): C;
	readonly phases: CheckpointPhaseHandlers<I, C, R>;
	abort?(context: {
		readonly runId: string;
		readonly input: I;
		readonly checkpoint: C;
		readonly signal: AbortSignal;
		readonly activity: ActivityContext;
	}): Promise<void>;
};
```

Referenced declarations: [`ActivityContext`](durable-engine.md#symbol-activitycontext), [`CheckpointPhase`](checkpoint-task.md#symbol-checkpointphase), [`CheckpointPhaseHandlers`](checkpoint-task.md#symbol-checkpointphasehandlers), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SignalValidator`](signal-validation.md#symbol-signalvalidator), [`StepOptions`](durable-engine.md#symbol-stepoptions), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `CheckpointTaskWake`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L19).

```ts
export type CheckpointTaskWake = SignalWake | {
	readonly kind: "children";
	readonly outcomes: readonly {
		readonly runId: string;
		readonly outcome: RunOutcome;
	}[];
};
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`SignalWake`](durable-engine.md#symbol-signalwake).

## Symbol `CheckpointTransition`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L27).

```ts
export type CheckpointTransition<C extends CheckpointPhase, R extends EngineJsonValue> = {
	readonly status: "running";
	readonly checkpoint: C;
	/** Report work outside the checkpoint or an expected repeat to readers of the journal. */
	readonly progress?: "external" | "intentional-repeat";
} | {
	readonly status: "sleeping";
	readonly checkpoint: C;
	readonly until?: number;
	readonly signals?: readonly SignalSubscription[];
} | {
	readonly status: "waiting";
	readonly checkpoint: C;
	readonly runIds: readonly string[];
	readonly policy?: "allSettled" | "any";
} | {
	readonly status: "completed";
	readonly result: R;
} | {
	readonly status: "failed";
	readonly error: string;
	readonly code?: string;
};
```

Referenced declarations: [`CheckpointPhase`](checkpoint-task.md#symbol-checkpointphase), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SignalSubscription`](durable-engine.md#symbol-signalsubscription).

## Symbol `CompiledCheckpointTask`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L92).

```ts
export type CompiledCheckpointTask<I extends EngineJsonValue = EngineJsonValue, R extends EngineJsonValue = EngineJsonValue> = {
	readonly name: string;
	readonly version: number;
	readonly workflow: WorkflowDefinition<I, R, ActivityMap>;
	readonly activities: ActivityMap;
};
```

Referenced declarations: [`ActivityMap`](durable-engine.md#symbol-activitymap), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `defineCheckpointTask`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/checkpoint-task.ts#L130).

```ts
export declare function defineCheckpointTask<I extends EngineJsonValue, C extends CheckpointPhase, R extends EngineJsonValue>(definition: CheckpointTaskDefinition<I, C, R>): CompiledCheckpointTask<I, R>;
```

Referenced declarations: [`CheckpointPhase`](checkpoint-task.md#symbol-checkpointphase), [`CheckpointTaskDefinition`](checkpoint-task.md#symbol-checkpointtaskdefinition), [`CompiledCheckpointTask`](checkpoint-task.md#symbol-compiledcheckpointtask), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).
