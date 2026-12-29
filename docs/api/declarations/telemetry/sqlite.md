# packages/telemetry/src/sqlite.ts

[API index](../../README.md)

Source: [`packages/telemetry/src/sqlite.ts`](../../../../packages/telemetry/src/sqlite.ts).

## Symbol `SqliteTelemetryContext`

Kind: class.

[Source declaration](../../../../packages/telemetry/src/sqlite.ts#L80).

```ts
export declare class SqliteTelemetryContext extends RecordingContext implements TelemetryStore, Disposable {
	constructor(path: string, options?: SqliteTelemetryOptions);
	get droppedSpans(): number;
	get droppedMeasurements(): number;
	ingest(batch: {
		readonly spans?: readonly StoredSpan[];
		readonly metrics?: readonly StoredMetric[];
	}): void;
	flush(): void;
	close(): void;
	[Symbol.dispose](): void;
	getTrace(traceId: string): Promise<StoredTrace | undefined>;
	findTraces(query?: TraceQuery): Promise<{
		traces: readonly StoredTrace[];
		cursor?: string;
	}>;
	findMetrics(query: MetricQuery): Promise<readonly StoredMetric[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/telemetry/src/sqlite.ts#L92) |
| `droppedSpans` | [Source](../../../../packages/telemetry/src/sqlite.ts#L111) |
| `droppedMeasurements` | [Source](../../../../packages/telemetry/src/sqlite.ts#L115) |
| `ingest` | [Source](../../../../packages/telemetry/src/sqlite.ts#L141) |
| `flush` | [Source](../../../../packages/telemetry/src/sqlite.ts#L147) |
| `close` | [Source](../../../../packages/telemetry/src/sqlite.ts#L177) |
| `[Symbol.dispose]` | [Source](../../../../packages/telemetry/src/sqlite.ts#L190) |
| `getTrace` | [Source](../../../../packages/telemetry/src/sqlite.ts#L194) |
| `findTraces` | [Source](../../../../packages/telemetry/src/sqlite.ts#L203) |
| `findMetrics` | [Source](../../../../packages/telemetry/src/sqlite.ts#L233) |

Referenced declarations: [`MetricQuery`](index.md#symbol-metricquery), [`RecordingContext`](recorders/memory.md#symbol-recordingcontext), [`SqliteTelemetryOptions`](sqlite.md#symbol-sqlitetelemetryoptions), [`StoredMetric`](index.md#symbol-storedmetric), [`StoredSpan`](index.md#symbol-storedspan), [`StoredTrace`](index.md#symbol-storedtrace), [`TelemetryStore`](index.md#symbol-telemetrystore), [`TraceQuery`](index.md#symbol-tracequery).

## Symbol `SqliteTelemetryOptions`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/sqlite.ts#L7).

```ts
export interface SqliteTelemetryOptions {
	readonly retentionMs?: number;
	readonly maxPending?: number;
	readonly onError?: (error: unknown) => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `retentionMs` | [Source](../../../../packages/telemetry/src/sqlite.ts#L8) |
| `maxPending` | [Source](../../../../packages/telemetry/src/sqlite.ts#L9) |
| `onError` | [Source](../../../../packages/telemetry/src/sqlite.ts#L10) |
