# packages/telemetry/src/conformance/adapter-fixture.ts

[API index](../../../README.md)

Source: [`packages/telemetry/src/conformance/adapter-fixture.ts`](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts).

## Symbol `TelemetryAdapterConformanceCase`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L12).

```ts
export interface TelemetryAdapterConformanceCase {
	readonly group: string;
	readonly name: string;
	run(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `group` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L13) |
| `name` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L14) |
| `run` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L15) |

## Symbol `TelemetryAdapterFixture`

Kind: interface.

[Source declaration](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L4).

```ts
export interface TelemetryAdapterFixture extends AsyncDisposable {
	readonly context: TelemetryContext;
	readonly propagation?: TelemetryPropagation;
	readonly metrics?: TelemetryMetrics;
	getMetrics?(): Promise<readonly RecordedTelemetryMeasurement[]>;
	getSpans(): Promise<readonly RecordedTelemetrySpan[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `context` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L5) |
| `propagation` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L6) |
| `metrics` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L7) |
| `getMetrics` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L8) |
| `getSpans` | [Source](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L9) |

Referenced declarations: [`RecordedTelemetryMeasurement`](../recorders/memory.md#symbol-recordedtelemetrymeasurement), [`RecordedTelemetrySpan`](../recorders/memory.md#symbol-recordedtelemetryspan), [`TelemetryContext`](../index.md#symbol-telemetrycontext), [`TelemetryMetrics`](../metrics.md#symbol-telemetrymetrics), [`TelemetryPropagation`](../index.md#symbol-telemetrypropagation).

## Symbol `TelemetryAdapterFixtureFactory`

Kind: type.

[Source declaration](../../../../../packages/telemetry/src/conformance/adapter-fixture.ts#L11).

```ts
export type TelemetryAdapterFixtureFactory = () => Promise<TelemetryAdapterFixture>;
```

Referenced declarations: [`TelemetryAdapterFixture`](adapter-fixture.md#symbol-telemetryadapterfixture).
