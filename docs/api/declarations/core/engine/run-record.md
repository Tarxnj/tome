# packages/core/src/engine/run-record.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/run-record.ts`](../../../../../packages/core/src/engine/run-record.ts).

## Symbol `PersistedRunRecord`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L55).

```ts
export type PersistedRunRecord = RunRecord & {
	readonly version: number;
	readonly concurrencyKey?: string;
	readonly input: EngineJsonValue;
	readonly leaseOwner?: string;
	readonly leaseExpiresAt?: number;
	readonly reclaimCount: number;
	readonly heartbeat?: EngineJsonValue;
	readonly wakeAt?: number;
	readonly waitingSignals?: readonly SignalSubscription[];
	readonly waitingActivities?: readonly string[];
	readonly blockedKey?: string;
	readonly cancelRequested: boolean;
	readonly cancelReason?: string;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly settledAt?: number;
};
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunRecord`](durable-engine.md#symbol-runrecord), [`SignalSubscription`](durable-engine.md#symbol-signalsubscription).

## Symbol `RunSummaryRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L189).

```ts
export type RunSummaryRow = {
	run_id: string;
	workflow: string;
	status: string;
	parent_run_id: string | null;
	parent_close_policy: string | null;
	supervision: string | null;
	session_name?: string | null;
	completion_json: string | null;
	output_json: string | null;
	error_json: string | null;
	cancel_reason: string | null;
};
```

## Symbol `assertRunId`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L18).

```ts
export declare function assertRunId(runId: string): void;
```

## Symbol `compareRecordKeys`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L249).

```ts
export declare function compareRecordKeys(a: string, b: string): number;
```

## Symbol `decodeCandidateOutcome`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L158).

```ts
export declare function decodeCandidateOutcome(json: string): RunOutcome;
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `decodeRunOutcome`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L222).

```ts
export declare function decodeRunOutcome<R extends EngineJsonValue = EngineJsonValue>(row: {
	readonly status: string;
	readonly output_json: string | null;
	readonly error_json: string | null;
	readonly cancel_reason: string | null;
}): RunOutcome<R> | undefined;
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `decodeRunSummary`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L204).

```ts
export declare function decodeRunSummary(row: RunSummaryRow): RunRecord;
```

Referenced declarations: [`RunRecord`](durable-engine.md#symbol-runrecord), [`RunSummaryRow`](run-record.md#symbol-runsummaryrow).

## Symbol `readChildOutcome`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L104).

```ts
export declare function readChildOutcome<T extends EngineJsonValue = EngineJsonValue>(value: EngineJsonValue): RunOutcome<T>;
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `readChildSelection`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L110).

```ts
export declare function readChildSelection<T extends EngineJsonValue = EngineJsonValue>(value: EngineJsonValue, runIds: readonly string[]): ChildRunSelection<T>;
```

Referenced declarations: [`ChildRunSelection`](durable-engine.md#symbol-childrunselection), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `readSignalWake`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L127).

```ts
export declare function readSignalWake<T extends EngineJsonValue = EngineJsonValue>(event: EngineJsonValue, subscriptions: readonly SignalSubscription[]): SignalWake<T>;
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`SignalSubscription`](durable-engine.md#symbol-signalsubscription), [`SignalWake`](durable-engine.md#symbol-signalwake).

## Symbol `readTrace`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L152).

```ts
export declare function readTrace(value: EngineJsonValue): Readonly<Record<string, string>>;
```

Referenced declarations: [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `runStateOf`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L165).

```ts
export declare function runStateOf(state: string | RunOutcome): RunState;
```

Referenced declarations: [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`RunState`](durable-engine.md#symbol-runstate).

## Symbol `snapshotRunOptions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/run-record.ts#L40).

```ts
export declare function snapshotRunOptions<I extends EngineJsonValue>(request: ChildRunOptions<I>): ChildRunOptions<I>;
```

Referenced declarations: [`ChildRunOptions`](durable-engine.md#symbol-childrunoptions), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).
