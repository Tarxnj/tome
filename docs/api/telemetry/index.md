# `@tome/telemetry`

[Package reference](README.md)

Source: [`packages/telemetry/src/index.ts`](../../../packages/telemetry/src/index.ts).

64 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`AttributeValue`](../declarations/telemetry/index.md#symbol-attributevalue) | type | type | `AttributeValue` |
| [`ExactTelemetryAttributes`](../declarations/telemetry/index.md#symbol-exacttelemetryattributes) | type | type | `ExactTelemetryAttributes` |
| [`FinishedSpan`](../declarations/telemetry/recorders/reporter.md#symbol-finishedspan) | type | type | `FinishedSpan` |
| [`HistogramOptions`](../declarations/telemetry/metrics.md#symbol-histogramoptions) | type | interface | `HistogramOptions` |
| [`InMemoryTelemetryContext`](../declarations/telemetry/recorders/memory.md#symbol-inmemorytelemetrycontext) | runtime, type | class | `InMemoryTelemetryContext` |
| [`InferEventAttributes`](../declarations/telemetry/index.md#symbol-infereventattributes) | type | type | `InferEventAttributes` |
| [`InferOptionalAttributes`](../declarations/telemetry/index.md#symbol-inferoptionalattributes) | type | type | `InferOptionalAttributes` |
| [`InferRequiredAndOptionalAttributes`](../declarations/telemetry/index.md#symbol-inferrequiredandoptionalattributes) | type | type | `InferRequiredAndOptionalAttributes` |
| [`InferStartAttributes`](../declarations/telemetry/index.md#symbol-inferstartattributes) | type | type | `InferStartAttributes` |
| [`InstrumentOptions`](../declarations/telemetry/metrics.md#symbol-instrumentoptions) | type | interface | `InstrumentOptions` |
| [`MetricQuery`](../declarations/telemetry/index.md#symbol-metricquery) | type | interface | `MetricQuery` |
| [`NOOP_TELEMETRY_CONTEXT`](../declarations/telemetry/recorders/noop.md#symbol-noop_telemetry_context) | runtime | value | `NOOP_TELEMETRY_CONTEXT` |
| [`NOOP_TELEMETRY_METRICS`](../declarations/telemetry/recorders/noop.md#symbol-noop_telemetry_metrics) | runtime | value | `NOOP_TELEMETRY_METRICS` |
| [`NOOP_TELEMETRY_PROPAGATION`](../declarations/telemetry/recorders/noop.md#symbol-noop_telemetry_propagation) | runtime | value | `NOOP_TELEMETRY_PROPAGATION` |
| [`RecordedTelemetryEvent`](../declarations/telemetry/recorders/memory.md#symbol-recordedtelemetryevent) | type | interface | `RecordedTelemetryEvent` |
| [`RecordedTelemetryLink`](../declarations/telemetry/recorders/memory.md#symbol-recordedtelemetrylink) | type | interface | `RecordedTelemetryLink` |
| [`RecordedTelemetryMeasurement`](../declarations/telemetry/recorders/memory.md#symbol-recordedtelemetrymeasurement) | type | interface | `RecordedTelemetryMeasurement` |
| [`RecordedTelemetrySpan`](../declarations/telemetry/recorders/memory.md#symbol-recordedtelemetryspan) | type | interface | `RecordedTelemetrySpan` |
| [`SchemaTelemetryCounter`](../declarations/telemetry/metrics.md#symbol-schematelemetrycounter) | type | type | `SchemaTelemetryCounter` |
| [`SchemaTelemetryHistogram`](../declarations/telemetry/metrics.md#symbol-schematelemetryhistogram) | type | type | `SchemaTelemetryHistogram` |
| [`SchemaTelemetrySpan`](../declarations/telemetry/index.md#symbol-schematelemetryspan) | type | type | `SchemaTelemetrySpan` |
| [`SpanAttributes`](../declarations/telemetry/index.md#symbol-spanattributes) | type | interface | `SpanAttributes` |
| [`SpanLink`](../declarations/telemetry/index.md#symbol-spanlink) | type | interface | `SpanLink` |
| [`SpanOptions`](../declarations/telemetry/index.md#symbol-spanoptions) | type | interface | `SpanOptions` |
| [`SpanReporterOptions`](../declarations/telemetry/recorders/reporter.md#symbol-spanreporteroptions) | type | interface | `SpanReporterOptions` |
| [`SpanStatus`](../declarations/telemetry/index.md#symbol-spanstatus) | type | type | `SpanStatus` |
| [`StoredMetric`](../declarations/telemetry/index.md#symbol-storedmetric) | type | interface | `StoredMetric` |
| [`StoredSpan`](../declarations/telemetry/index.md#symbol-storedspan) | type | interface | `StoredSpan` |
| [`StoredTrace`](../declarations/telemetry/index.md#symbol-storedtrace) | type | interface | `StoredTrace` |
| [`TelemetryAttributeDefinition`](../declarations/telemetry/index.md#symbol-telemetryattributedefinition) | type | type | `TelemetryAttributeDefinition` |
| [`TelemetryAttributeMetadata`](../declarations/telemetry/index.md#symbol-telemetryattributemetadata) | type | interface | `TelemetryAttributeMetadata` |
| [`TelemetryAttributeType`](../declarations/telemetry/index.md#symbol-telemetryattributetype) | type | type | `TelemetryAttributeType` |
| [`TelemetryCarrier`](../declarations/telemetry/index.md#symbol-telemetrycarrier) | type | type | `TelemetryCarrier` |
| [`TelemetryContext`](../declarations/telemetry/index.md#symbol-telemetrycontext) | type | interface | `TelemetryContext` |
| [`TelemetryCounter`](../declarations/telemetry/metrics.md#symbol-telemetrycounter) | type | interface | `TelemetryCounter` |
| [`TelemetryEventAttributeDefinition`](../declarations/telemetry/index.md#symbol-telemetryeventattributedefinition) | type | type | `TelemetryEventAttributeDefinition` |
| [`TelemetryEventDefinition`](../declarations/telemetry/index.md#symbol-telemetryeventdefinition) | type | interface | `TelemetryEventDefinition` |
| [`TelemetryHistogram`](../declarations/telemetry/metrics.md#symbol-telemetryhistogram) | type | interface | `TelemetryHistogram` |
| [`TelemetryMetricAttributeDefinition`](../declarations/telemetry/metrics.md#symbol-telemetrymetricattributedefinition) | type | type | `TelemetryMetricAttributeDefinition` |
| [`TelemetryMetricDefinition`](../declarations/telemetry/metrics.md#symbol-telemetrymetricdefinition) | type | type | `TelemetryMetricDefinition` |
| [`TelemetryMetrics`](../declarations/telemetry/metrics.md#symbol-telemetrymetrics) | type | interface | `TelemetryMetrics` |
| [`TelemetryParentDefinition`](../declarations/telemetry/index.md#symbol-telemetryparentdefinition) | type | type | `TelemetryParentDefinition` |
| [`TelemetryPropagation`](../declarations/telemetry/index.md#symbol-telemetrypropagation) | type | interface | `TelemetryPropagation` |
| [`TelemetrySchemaDefinition`](../declarations/telemetry/index.md#symbol-telemetryschemadefinition) | type | interface | `TelemetrySchemaDefinition` |
| [`TelemetrySchemaSpanEndAttributes`](../declarations/telemetry/index.md#symbol-telemetryschemaspanendattributes) | type | type | `TelemetrySchemaSpanEndAttributes` |
| [`TelemetrySchemaSpanEventAttributes`](../declarations/telemetry/index.md#symbol-telemetryschemaspaneventattributes) | type | type | `TelemetrySchemaSpanEventAttributes` |
| [`TelemetrySchemaSpanEventName`](../declarations/telemetry/index.md#symbol-telemetryschemaspaneventname) | type | type | `TelemetrySchemaSpanEventName` |
| [`TelemetrySchemaSpanName`](../declarations/telemetry/index.md#symbol-telemetryschemaspanname) | type | type | `TelemetrySchemaSpanName` |
| [`TelemetrySchemaSpanStartAttributes`](../declarations/telemetry/index.md#symbol-telemetryschemaspanstartattributes) | type | type | `TelemetrySchemaSpanStartAttributes` |
| [`TelemetrySchemaSpanUnion`](../declarations/telemetry/index.md#symbol-telemetryschemaspanunion) | type | type | `TelemetrySchemaSpanUnion` |
| [`TelemetrySpan`](../declarations/telemetry/index.md#symbol-telemetryspan) | type | interface | `TelemetrySpan` |
| [`TelemetrySpanDefinition`](../declarations/telemetry/index.md#symbol-telemetryspandefinition) | type | interface | `TelemetrySpanDefinition` |
| [`TelemetryStartAttributeDefinition`](../declarations/telemetry/index.md#symbol-telemetrystartattributedefinition) | type | type | `TelemetryStartAttributeDefinition` |
| [`TelemetryStore`](../declarations/telemetry/index.md#symbol-telemetrystore) | type | interface | `TelemetryStore` |
| [`TelemetryUpDownCounter`](../declarations/telemetry/metrics.md#symbol-telemetryupdowncounter) | type | interface | `TelemetryUpDownCounter` |
| [`TraceQuery`](../declarations/telemetry/index.md#symbol-tracequery) | type | interface | `TraceQuery` |
| [`TypedSpanStarter`](../declarations/telemetry/index.md#symbol-typedspanstarter) | type | type | `TypedSpanStarter` |
| [`TypedTelemetryMetrics`](../declarations/telemetry/metrics.md#symbol-typedtelemetrymetrics) | type | interface | `TypedTelemetryMetrics` |
| [`createSpanReporter`](../declarations/telemetry/recorders/reporter.md#symbol-createspanreporter) | runtime | function | `createSpanReporter` |
| [`createTypedMetrics`](../declarations/telemetry/metrics.md#symbol-createtypedmetrics) | runtime | function | `createTypedMetrics` |
| [`createTypedSpanStarter`](../declarations/telemetry/index.md#symbol-createtypedspanstarter) | runtime | function | `createTypedSpanStarter` |
| [`defineTelemetrySchema`](../declarations/telemetry/index.md#symbol-definetelemetryschema) | runtime | function | `defineTelemetrySchema` |
| [`isolateTelemetry`](../declarations/telemetry/recorders/isolate.md#symbol-isolatetelemetry) | runtime | function | `isolateTelemetry` |
| [`telemetryNow`](../declarations/telemetry/recorders/memory.md#symbol-telemetrynow) | runtime | function | `telemetryNow` |
