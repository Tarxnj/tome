# packages/telemetry/src/metrics.ts

[API index](../../README.md)

Source: [`packages/telemetry/src/metrics.ts`](../../../../packages/telemetry/src/metrics.ts).

## Symbol `Definition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L51).

```ts
type Definition<S extends TelemetrySchemaDefinition, N extends string> = S extends TelemetrySchemaDefinition ? N extends keyof Definitions<S> ? Definitions<S>[N] : never : never;
```

Referenced declarations: [`Definitions`](metrics.md#symbol-definitions), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `Definitions`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L40).

```ts
type Definitions<S extends TelemetrySchemaDefinition> = S extends {
	metrics: infer M extends Record<string, TelemetryMetricDefinition>;
} ? M : Record<never, never>;
```

Referenced declarations: [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `Duplicates`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L56).

```ts
type Duplicates<S extends readonly TelemetrySchemaDefinition[], Seen extends string = never> = S extends readonly [
	infer First extends TelemetrySchemaDefinition,
	...infer Rest extends readonly TelemetrySchemaDefinition[]
] ? Extract<keyof Definitions<First>, Seen> | Duplicates<Rest, Seen | (keyof Definitions<First> & string)> : never;
```

Referenced declarations: [`Definitions`](metrics.md#symbol-definitions), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `HistogramOptions`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L14).

```ts
export interface HistogramOptions extends InstrumentOptions {
	boundaries?: readonly number[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `boundaries` | [Source](../../../../packages/telemetry/src/metrics.ts#L15) |

Referenced declarations: [`InstrumentOptions`](metrics.md#symbol-instrumentoptions).

## Symbol `InstrumentOptions`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L10).

```ts
export interface InstrumentOptions {
	description?: string;
	unit?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `description` | [Source](../../../../packages/telemetry/src/metrics.ts#L11) |
| `unit` | [Source](../../../../packages/telemetry/src/metrics.ts#L12) |

## Symbol `MeasurementArguments`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L63).

```ts
type MeasurementArguments<D extends TelemetryMetricDefinition, A extends MetricAttributes<D>, Tail extends unknown[] = []> = {
	[N in keyof D["attributes"]]: D["attributes"][N]["required"] extends true ? N : never;
}[keyof D["attributes"]] extends never ? [attributes?: ExactTelemetryAttributes<MetricAttributes<D>, A>, ...Tail] : [attributes: ExactTelemetryAttributes<MetricAttributes<D>, A>, ...Tail];
```

Referenced declarations: [`ExactTelemetryAttributes`](index.md#symbol-exacttelemetryattributes), [`MetricAttributes`](metrics.md#symbol-metricattributes), [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition).

## Symbol `MetricAttributes`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L62).

```ts
type MetricAttributes<D extends TelemetryMetricDefinition> = InferRequiredAndOptionalAttributes<D["attributes"]>;
```

Referenced declarations: [`InferRequiredAndOptionalAttributes`](index.md#symbol-inferrequiredandoptionalattributes), [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition).

## Symbol `MetricNames`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L45).

```ts
type MetricNames<S extends TelemetrySchemaDefinition, K extends TelemetryMetricDefinition["kind"]> = S extends TelemetrySchemaDefinition ? {
	[N in keyof Definitions<S>]: Definitions<S>[N] extends {
		kind: K;
	} ? N : never;
}[keyof Definitions<S>] & string : never;
```

Referenced declarations: [`Definitions`](metrics.md#symbol-definitions), [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition), [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `SchemaTelemetryCounter`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L73).

```ts
export type SchemaTelemetryCounter<D extends TelemetryMetricDefinition> = {
	add<const Attributes extends MetricAttributes<D> = MetricAttributes<D>>(value: number, ...args: MeasurementArguments<D, Attributes>): void;
};
```

Referenced declarations: [`MeasurementArguments`](metrics.md#symbol-measurementarguments), [`MetricAttributes`](metrics.md#symbol-metricattributes), [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition).

## Symbol `SchemaTelemetryHistogram`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L79).

```ts
export type SchemaTelemetryHistogram<D extends TelemetryMetricDefinition> = {
	record<const Attributes extends MetricAttributes<D> = MetricAttributes<D>>(value: number, ...args: MeasurementArguments<D, Attributes, [context?: TelemetryContext]>): void;
};
```

Referenced declarations: [`MeasurementArguments`](metrics.md#symbol-measurementarguments), [`MetricAttributes`](metrics.md#symbol-metricattributes), [`TelemetryContext`](index.md#symbol-telemetrycontext), [`TelemetryMetricDefinition`](metrics.md#symbol-telemetrymetricdefinition).

## Symbol `Schemas`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L39).

```ts
type Schemas = readonly [TelemetrySchemaDefinition, ...TelemetrySchemaDefinition[]];
```

Referenced declarations: [`TelemetrySchemaDefinition`](index.md#symbol-telemetryschemadefinition).

## Symbol `TelemetryCounter`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L17).

```ts
export interface TelemetryCounter {
	add(value: number, attributes?: SpanAttributes): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `add` | [Source](../../../../packages/telemetry/src/metrics.ts#L18) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes).

## Symbol `TelemetryHistogram`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L23).

```ts
export interface TelemetryHistogram {
	record(value: number, attributes?: SpanAttributes, context?: TelemetryContext): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `record` | [Source](../../../../packages/telemetry/src/metrics.ts#L24) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes), [`TelemetryContext`](index.md#symbol-telemetrycontext).

## Symbol `TelemetryMetricAttributeDefinition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L32).

```ts
export type TelemetryMetricAttributeDefinition = TelemetryStartAttributeDefinition & {
	cardinality?: "low";
};
```

Referenced declarations: [`TelemetryStartAttributeDefinition`](index.md#symbol-telemetrystartattributedefinition).

## Symbol `TelemetryMetricDefinition`

Kind: type.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L33).

```ts
export type TelemetryMetricDefinition = {
	description: string;
	unit?: string;
	attributes: Record<string, TelemetryMetricAttributeDefinition>;
} & ({
	kind: "counter" | "upDownCounter";
	boundaries?: never;
} | {
	kind: "histogram";
	boundaries?: readonly number[];
});
```

Referenced declarations: [`TelemetryMetricAttributeDefinition`](metrics.md#symbol-telemetrymetricattributedefinition).

## Symbol `TelemetryMetrics`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L27).

```ts
export interface TelemetryMetrics {
	counter(name: string, options?: InstrumentOptions): TelemetryCounter;
	upDownCounter(name: string, options?: InstrumentOptions): TelemetryUpDownCounter;
	histogram(name: string, options?: HistogramOptions): TelemetryHistogram;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `counter` | [Source](../../../../packages/telemetry/src/metrics.ts#L28) |
| `upDownCounter` | [Source](../../../../packages/telemetry/src/metrics.ts#L29) |
| `histogram` | [Source](../../../../packages/telemetry/src/metrics.ts#L30) |

Referenced declarations: [`HistogramOptions`](metrics.md#symbol-histogramoptions), [`InstrumentOptions`](metrics.md#symbol-instrumentoptions), [`TelemetryCounter`](metrics.md#symbol-telemetrycounter), [`TelemetryHistogram`](metrics.md#symbol-telemetryhistogram), [`TelemetryUpDownCounter`](metrics.md#symbol-telemetryupdowncounter).

## Symbol `TelemetryUpDownCounter`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L20).

```ts
export interface TelemetryUpDownCounter {
	add(value: number, attributes?: SpanAttributes): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `add` | [Source](../../../../packages/telemetry/src/metrics.ts#L21) |

Referenced declarations: [`SpanAttributes`](index.md#symbol-spanattributes).

## Symbol `TypedTelemetryMetrics`

Kind: interface.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L85).

```ts
export interface TypedTelemetryMetrics<S extends Schemas> {
	counter<N extends MetricNames<S[number], "counter">>(name: N): SchemaTelemetryCounter<Definition<S[number], N>>;
	upDownCounter<N extends MetricNames<S[number], "upDownCounter">>(name: N): SchemaTelemetryCounter<Definition<S[number], N>>;
	histogram<N extends MetricNames<S[number], "histogram">>(name: N): SchemaTelemetryHistogram<Definition<S[number], N>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `counter` | [Source](../../../../packages/telemetry/src/metrics.ts#L86) |
| `upDownCounter` | [Source](../../../../packages/telemetry/src/metrics.ts#L87) |
| `histogram` | [Source](../../../../packages/telemetry/src/metrics.ts#L90) |

Referenced declarations: [`Definition`](metrics.md#symbol-definition), [`MetricNames`](metrics.md#symbol-metricnames), [`SchemaTelemetryCounter`](metrics.md#symbol-schematelemetrycounter), [`SchemaTelemetryHistogram`](metrics.md#symbol-schematelemetryhistogram), [`Schemas`](metrics.md#symbol-schemas).

## Symbol `createTypedMetrics`

Kind: function.

[Source declaration](../../../../packages/telemetry/src/metrics.ts#L94).

```ts
export declare function createTypedMetrics<const S extends Schemas>(metrics: TelemetryMetrics, schemas: S & ([Duplicates<S>] extends [never] ? unknown : {
	readonly "duplicate telemetry metric names": Duplicates<S>;
})): TypedTelemetryMetrics<S>;
```

Referenced declarations: [`Duplicates`](metrics.md#symbol-duplicates), [`Schemas`](metrics.md#symbol-schemas), [`TelemetryMetrics`](metrics.md#symbol-telemetrymetrics), [`TypedTelemetryMetrics`](metrics.md#symbol-typedtelemetrymetrics).
