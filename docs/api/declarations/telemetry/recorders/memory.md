# packages/telemetry/src/recorders/memory.ts

[API index](../../../README.md)

Source: [`packages/telemetry/src/recorders/memory.ts`](../../../../../packages/telemetry/src/recorders/memory.ts).

## Symbol `InMemoryTelemetryContext`

Kind: class.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L276).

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
| `metrics` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L279) |
| `propagation` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L280) |
| `startSpan` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L290) |
| `inject` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L293) |
| `extract` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L297) |
| `counter` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L321) |
| `upDownCounter` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L324) |
| `histogram` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L327) |
| `getTrace` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L330) |
| `findTraces` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L335) |
| `findMetrics` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L369) |
| `getMetrics` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L391) |
| `getSpans` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L399) |

Referenced declarations: [`HistogramOptions`](../metrics.md#symbol-histogramoptions), [`InstrumentOptions`](../metrics.md#symbol-instrumentoptions), [`MetricQuery`](../index.md#symbol-metricquery), [`RecordedTelemetryMeasurement`](memory.md#symbol-recordedtelemetrymeasurement), [`RecordedTelemetrySpan`](memory.md#symbol-recordedtelemetryspan), [`SpanOptions`](../index.md#symbol-spanoptions), [`StoredMetric`](../index.md#symbol-storedmetric), [`StoredTrace`](../index.md#symbol-storedtrace), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier), [`TelemetryContext`](../index.md#symbol-telemetrycontext), [`TelemetryCounter`](../metrics.md#symbol-telemetrycounter), [`TelemetryHistogram`](../metrics.md#symbol-telemetryhistogram), [`TelemetryMetrics`](../metrics.md#symbol-telemetrymetrics), [`TelemetryPropagation`](../index.md#symbol-telemetrypropagation), [`TelemetrySpan`](../index.md#symbol-telemetryspan), [`TelemetryStore`](../index.md#symbol-telemetrystore), [`TelemetryUpDownCounter`](../metrics.md#symbol-telemetryupdowncounter), [`TraceQuery`](../index.md#symbol-tracequery).

## Symbol `RecordedTelemetryEvent`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L29).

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
| `name` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L30) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L31) |

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes).

## Symbol `RecordedTelemetryLink`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L33).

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
| `context` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L34) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L35) |

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier).

## Symbol `RecordedTelemetryMeasurement`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L37).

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
| `kind` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L38) |
| `name` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L39) |
| `description` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L40) |
| `unit` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L41) |
| `boundaries` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L42) |
| `value` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L43) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L44) |
| `context` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L45) |

Referenced declarations: [`SpanAttributes`](../index.md#symbol-spanattributes), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier).

## Symbol `RecordedTelemetrySpan`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L47).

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
| `id` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L48) |
| `parentId` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L49) |
| `context` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L50) |
| `parentContext` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L51) |
| `links` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L52) |
| `name` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L53) |
| `attributes` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L54) |
| `events` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L55) |
| `status` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L56) |
| `settled` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L57) |
| `endSequence` | [Source](../../../../../packages/telemetry/src/recorders/memory.ts#L58) |

Referenced declarations: [`RecordedTelemetryEvent`](memory.md#symbol-recordedtelemetryevent), [`RecordedTelemetryLink`](memory.md#symbol-recordedtelemetrylink), [`SpanAttributes`](../index.md#symbol-spanattributes), [`SpanStatus`](../index.md#symbol-spanstatus), [`TelemetryCarrier`](../index.md#symbol-telemetrycarrier).

## Symbol `telemetryNow`

Kind: function.

[Source declaration](../../../../../packages/telemetry/src/recorders/memory.ts#L95).

```ts
export declare function telemetryNow(): number;
```
