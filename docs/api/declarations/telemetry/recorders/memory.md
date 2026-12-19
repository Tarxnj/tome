# packages/telemetry/src/recorders/memory.ts

[API index](../../../README.md)

Source: [`packages/telemetry/src/recorders/memory.ts`](../../../../../packages/telemetry/src/recorders/memory.ts).

## Symbol `InMemoryTelemetryContext`

Kind: class.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L289).

```ts
export declare class InMemoryTelemetryContext implements TelemetryContext, TelemetryPropagation, TelemetryMetrics, TelemetryStore {
	readonly metrics: TelemetryMetrics;
	readonly propagation: TelemetryPropagation;
	startSpan<T>(options: SpanOptions, callback: (span: TelemetrySpan) => T | Promise<T>): Promise<T>;
	inject(context: TelemetryContext): TelemetryCarrier | undefined;
	extract(carrier: TelemetryCarrier | undefined): TelemetryContext;
	counter(name: string, options?: InstrumentOptions): TelemetryCounter;
	upDownCounter(name: string, options?: InstrumentOptions): TelemetryUpDownCounter;
	histogram(name: string, options?: HistogramOptions): TelemetryHistogram;
	getTrace(traceId: string): Promise<StoredTrace | undefined>;
	findTraces(query?: TraceQuery): Promise<{
		traces: readonly StoredTrace[];
		cursor?: string;
	}>;
	findMetrics(query: MetricQuery): Promise<readonly StoredMetric[]>;
	getMetrics(): readonly RecordedTelemetryMeasurement[];
	getSpans(): readonly RecordedTelemetrySpan[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `metrics` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L292) |
| `propagation` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L293) |
| `startSpan` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L303) |
| `inject` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L306) |
| `extract` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L310) |
| `counter` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L334) |
| `upDownCounter` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L337) |
| `histogram` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L340) |
| `getTrace` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L343) |
| `findTraces` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L348) |
| `findMetrics` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L382) |
| `getMetrics` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L403) |
| `getSpans` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L411) |

Referenced declarations: [`HistogramOptions`](../metrics.md#symbol-histogramoptions), [`InstrumentOptions`](../metrics.md#symbol-instrumentoptions), [`MetricQuery`](../index.md#symbol-metricquery), [`RecordedTelemetryMeasurement`](memory.md#symbol-recordedtelemetrymeasurement), [`RecordedTelemetrySpan`](memory.md#symbol-recordedtelemetryspan), [`SpanOptions`](../index.md#symbol-spanoptions), [`StoredMetric`](../index.md#symbol-storedmetric), [`StoredTrace`](../index.md#symbol-storedtrace), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier), [`TelemetryContext`](../index.md#symbol-telemetrycontext), [`TelemetryCounter`](../metrics.md#symbol-telemetrycounter), [`TelemetryHistogram`](../metrics.md#symbol-telemetryhistogram), [`TelemetryMetrics`](../metrics.md#symbol-telemetrymetrics), [`TelemetryPropagation`](../index.md#symbol-telemetrypropagation), [`TelemetrySpan`](../index.md#symbol-telemetryspan), [`TelemetryStore`](../index.md#symbol-telemetrystore), [`TelemetryUpDownCounter`](../metrics.md#symbol-telemetryupdowncounter), [`TraceQuery`](../index.md#symbol-tracequery).

## Symbol `RecordedTelemetryEvent`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L28).

```ts
export interface RecordedTelemetryEvent {
	readonly name: string;
	readonly attributes: Readonly<SpanAttributes>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L29) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L30) |

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes).

## Symbol `RecordedTelemetryLink`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L32).

```ts
export interface RecordedTelemetryLink {
	readonly context: Readonly<TelemetryCarrier>;
	readonly attributes: Readonly<SpanAttributes>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `context` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L33) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L34) |

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier).

## Symbol `RecordedTelemetryMeasurement`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L36).

```ts
export interface RecordedTelemetryMeasurement {
	readonly kind: "counter" | "upDownCounter" | "histogram";
	readonly name: string;
	readonly description?: string;
	readonly unit?: string;
	readonly boundaries?: readonly number[];
	readonly value: number;
	readonly attributes: Readonly<SpanAttributes>;
	readonly context: Readonly<TelemetryCarrier> | null;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `kind` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L37) |
| `name` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L38) |
| `description` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L39) |
| `unit` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L40) |
| `boundaries` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L41) |
| `value` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L42) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L43) |
| `context` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L44) |

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier).

## Symbol `RecordedTelemetrySpan`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L46).

```ts
export interface RecordedTelemetrySpan {
	readonly id: number;
	readonly parentId: number | null;
	readonly context: Readonly<TelemetryCarrier>;
	readonly parentContext: Readonly<TelemetryCarrier> | null;
	readonly links: readonly RecordedTelemetryLink[];
	readonly name: string;
	readonly attributes: Readonly<SpanAttributes>;
	readonly events: readonly RecordedTelemetryEvent[];
	readonly status: SpanStatus;
	readonly settled: boolean;
	readonly endSequence?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L47) |
| `parentId` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L48) |
| `context` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L49) |
| `parentContext` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L50) |
| `links` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L51) |
| `name` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L52) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L53) |
| `events` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L54) |
| `status` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L55) |
| `settled` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L56) |
| `endSequence` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L57) |

Referenced declarations: [`RecordedTelemetryEvent`](memory.md#symbol-recordedtelemetryevent), [`RecordedTelemetryLink`](memory.md#symbol-recordedtelemetrylink), [`SpanAttributes`](../index.md#symbol-spanattributes), [`SpanStatus`](../index.md#symbol-spanstatus), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier).

## Symbol `telemetryNow`

Kind: function.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L94).

```ts
export declare function telemetryNow(): number;
```
