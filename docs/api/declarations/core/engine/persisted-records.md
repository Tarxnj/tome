# packages/core/src/engine/persisted-records.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/persisted-records.ts`](../../../../../packages/core/src/engine/persisted-records.ts).

## Symbol `EngineJournalEntry`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L55).

```ts
export type EngineJournalEntry = {
	readonly runId: string;
	readonly stepKey: string;
	readonly kind: EngineJournalKind;
	readonly activity?: string;
	readonly status: "ok" | "err";
	readonly value: EngineJsonValue;
	readonly createdAt: number;
};
```

Referenced declarations: [`EngineJournalKind`](persisted-records.md#symbol-enginejournalkind), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue).

## Symbol `EngineJournalKind`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L54).

```ts
export type EngineJournalKind = (typeof journalKinds)[number];
```

Referenced declarations: [`journalKinds`](persisted-records.md#symbol-journalkinds).

## Symbol `PersistedJournalRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L32).

```ts
export type PersistedJournalRow<N extends SqlNumber> = {
	run_id: string;
	step_key: string;
	kind: string;
	activity: string | null;
	status: string;
	value_json: string;
	created_at: N;
};
```

Referenced declarations: [`SqlNumber`](persisted-records.md#symbol-sqlnumber).

## Symbol `PersistedRunRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L8).

```ts
export type PersistedRunRow<N extends SqlNumber> = RunSummaryRow & {
	definition_revision: string | null;
	waiting_activities_json: string | null;
	/** Only projection queries join the scheduler's lock state. */
	blocked_key?: string | null;
	version: N;
	concurrency_key: string | null;
	concurrency_acquired: N;
	input_json: string;
	trace_json: string | null;
	lease_owner: string | null;
	lease_expires_at: N | null;
	lease_epoch: N;
	reclaim_count: N;
	heartbeat_json: string | null;
	wake_at: N | null;
	waiting_signals_json: string | null;
	cancel_requested: N;
	created_at: N;
	updated_at: N;
	settled_at: N | null;
	signal_schemas_json: string | null;
};
```

Referenced declarations: [`RunSummaryRow`](run-record.md#symbol-runsummaryrow), [`SqlNumber`](persisted-records.md#symbol-sqlnumber).

## Symbol `SqlNumber`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L6).

```ts
export type SqlNumber = number | string | bigint;
```

## Symbol `WaitRow`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L89).

```ts
export type WaitRow = {
	wake_at: SqlNumber | null;
	waiting_signals_json: string | null;
	waiting_activities_json?: string | null;
	blocked_key?: string | null;
};
```

Referenced declarations: [`SqlNumber`](persisted-records.md#symbol-sqlnumber).

## Symbol `WorkerRunRecord`

Kind: type.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L139).

```ts
export type WorkerRunRecord = PersistedRunRecord & {
	readonly missingWorkflowVersion?: number;
};
```

Referenced declarations: [`PersistedRunRecord`](run-record.md#symbol-persistedrunrecord).

## Symbol `decodeCancellationRequest`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L107).

```ts
export declare function decodeCancellationRequest(row: Pick<PersistedRunRow<SqlNumber>, "cancel_requested" | "cancel_reason">): Extract<RunOutcome, {
	status: "cancelled";
}> | undefined;
```

Referenced declarations: [`PersistedRunRow`](persisted-records.md#symbol-persistedrunrow), [`RunOutcome`](durable-engine.md#symbol-runoutcome), [`SqlNumber`](persisted-records.md#symbol-sqlnumber).

## Symbol `decodeJournalEntry`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L158).

```ts
export declare function decodeJournalEntry(row: PersistedJournalRow<SqlNumber>): EngineJournalEntry;
```

Referenced declarations: [`EngineJournalEntry`](persisted-records.md#symbol-enginejournalentry), [`PersistedJournalRow`](persisted-records.md#symbol-persistedjournalrow), [`SqlNumber`](persisted-records.md#symbol-sqlnumber).

## Symbol `decodePersistedRun`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L117).

```ts
export declare function decodePersistedRun(row: PersistedRunRow<SqlNumber>): PersistedRunRecord;
```

Referenced declarations: [`PersistedRunRecord`](run-record.md#symbol-persistedrunrecord), [`PersistedRunRow`](persisted-records.md#symbol-persistedrunrow), [`SqlNumber`](persisted-records.md#symbol-sqlnumber).

## Symbol `decodeSignalSubscriptions`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L78).

```ts
export declare function decodeSignalSubscriptions(json: string): SignalSubscription[];
```

Referenced declarations: [`SignalSubscription`](durable-engine.md#symbol-signalsubscription).

## Symbol `decodeWorkerRun`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L141).

```ts
export declare function decodeWorkerRun(row: PersistedRunRow<SqlNumber>, host: {
	readonly worker: boolean;
	readonly missingCodePolicy: "wait" | "fail";
	resolveWorkflow(name: string, version?: number): WorkflowDefinition | undefined;
}): WorkerRunRecord;
```

Referenced declarations: [`PersistedRunRow`](persisted-records.md#symbol-persistedrunrow), [`SqlNumber`](persisted-records.md#symbol-sqlnumber), [`WorkerRunRecord`](persisted-records.md#symbol-workerrunrecord), [`WorkflowDefinition`](durable-engine.md#symbol-workflowdefinition).

## Symbol `journalKinds`

Kind: value.

[Source declaration](../../../../../packages/core/src/engine/persisted-records.ts#L42).

```ts
declare const journalKinds: readonly ["now", "uuid", "step", "sleep", "signal", "child", "activity_child", "wait_child", "wait_any_child", "version"];
```
