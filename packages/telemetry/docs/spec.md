# Telemetry specification

## Entry points

`@tome/telemetry` exports runtime contracts, schemas, disabled adapters, and the memory adapter. `@tome/telemetry/conformance` exports adapter cases and fixture types. `@tome/telemetry/render` formats recorded traces. The root entry has no external dependencies.

`@tome/telemetry/sqlite` exports the [SQLite adapter](#sqlite-adapter) for Node applications.

`@tome/telemetry/opentelemetry` is a separate entry point. `createOpenTelemetry()` uses the host's tracer, meter and propagator through the optional `@opentelemetry/api` peer. The host configures export, flush and shutdown. If an SDK operation throws, the adapter skips the failed recording operation and preserves the application callback's result or error. Omitting `telemetry` in `createRuntime()` selects the disabled context and loads no OpenTelemetry adapter.

## Adapter failure handling

Use `isolateTelemetry(context, onFailure)` to protect the work inside an adapter. The agent runtime applies it at the activity host boundary. The wrapper keeps the first callback promise, including when an adapter calls the callback twice or throws after starting it. If the adapter returns or throws without calling the callback, a disabled span runs it. An exception from the operation wins over one from the adapter. Synchronous recording failures and rejected writes from event, attribute, status, link and metric callbacks reach the error observer. The adapter can call back before its first invocation has returned. Both calls share that first result. A missing carrier starts a new trace. No timer interrupts a hung adapter.

The wrapper tracks original contexts through weak references. Propagation, span links and metrics use the original adapter identities. Use the wrapped context for injection. A raw adapter can only identify contexts it created.

### Passive notifications

`notifyObserver(callback, onError?)` from `@tome/telemetry/observer` calls the callback in the current turn. A thrown error or rejected promise goes to the error listener. A failure in that listener ends reporting. These notifications never wait for delivery. Use a separate flush operation if the destination needs one.

`createSpanReporter()` takes a copy of attributes, including their arrays, when they are set. Later changes through the span cannot affect a finished report. A sink can return a promise. A rejected delivery goes to `onError` and leaves the original application result intact.

## Context and span lifecycle

`TelemetryContext.startSpan(options, callback)` returns a promise and invokes the callback synchronously, exactly once. The callback receives a `TelemetrySpan`, which also starts child spans. `SpanOptions` contains `name`, optional `attributes`, and optional `links`.

A normal return or fulfilled promise produces an `ok` status unless an explicit status was set. With valid instrumentation data, a synchronous throw or asynchronous rejection preserves the callback's rejection value.

| Span method                    | Behavior                                                    |
| ------------------------------ | ----------------------------------------------------------- |
| `startSpan(options, callback)` | Starts a child while the parent is active.                  |
| `setAttributes(attributes)`    | Merges defined values. Later values replace earlier values. |
| `addEvent(name, attributes?)`  | Appends an event in call order.                             |
| `setStatus(status)`            | Sets the explicit status. The last successful call wins.    |
| `addLink(link)`                | Appends a relationship without changing the parent.         |

Recording methods are synchronous. Callers supply trusted typed inputs; behavior for malformed inputs is unspecified. After settlement, recording calls have no effect. A settled span's `startSpan()` still executes the child callback and preserves its result, but records no child.

Getter failures while reading attributes, links, status, or propagation data pass to the caller. The metric recorder retains supplied numeric values and histogram boundaries without filtering. Validate data before passing it to the adapter when it comes from an untrusted source.

`SpanStatus` is `{ status: "ok" }` or `{ status: "error", error?: { name, message } }`. Explicit status survives a later callback rejection. A returned error result is ordinary data until the caller sets an error status.

`AttributeValue` accepts strings, numbers, booleans, and readonly arrays of each scalar type. `SpanAttributes` maps names to values or `undefined`. Undefined values are ignored. The memory adapter copies arrays and returns detached snapshots.

Callers pass parent contexts explicitly. There is no global current span and no public `end()` method.

Contexts expose optional `metrics` and `propagation` capabilities. Child spans and extracted parents carry the same adapter objects. Inactive descendants keep these capabilities even though they record no spans. A completed span can therefore retain its adapter. Applications own root adapters; invocation contexts carry callback spans. A tracing-only adapter can implement `startSpan()` without metrics or propagation.

## Propagation and links

`TelemetryPropagation` is an optional adapter capability. `inject(context)` returns a detached `TelemetryCarrier` or `undefined` for an unknown context. `extract(carrier)` returns a receiver-owned parent context. Missing or unknown carriers fall back to the receiver's root. Recognized identity fields are opaque strings.

`TelemetryCarrier` is `Record<string, string>`. Its encoding belongs to the adapter. Transport code serializes carriers, not contexts or spans. Injection and extraction are synchronous. Transport owners enforce carrier size limits. Correlation data grants no identity, permissions, or ownership.

An intermediary using `createSpanReporter()` can inject an extracted parent directly. The next process continues the trace under the same parent. Each injection returns a fresh carrier with only the recognized trace and parent identifiers. The reporter provides propagation without metrics. When recording is off, nested work can still forward an existing parent without reporting a new span.

`SpanLink` contains a target `context` and optional `attributes`. Links append in order and copy their attributes. Known settled targets remain injectable and linkable. Unknown targets are ignored. A settled source accepts no additional links.

## Measurements

`TelemetryMetrics` is an optional adapter capability:

| Factory                         | Instrument method                      | Accepted values             |
| ------------------------------- | -------------------------------------- | --------------------------- |
| `counter(name, options?)`       | `add(value, attributes?)`              | Finite, nonnegative values. |
| `upDownCounter(name, options?)` | `add(value, attributes?)`              | Finite signed values.       |
| `histogram(name, options?)`     | `record(value, attributes?, context?)` | Finite signed values.       |

`InstrumentOptions` contains optional `description` and `unit` strings. `HistogramOptions` adds optional `boundaries`. Boundaries must be finite and strictly increasing. They are hints for the adapter's aggregation policy.

The optional histogram context identifies an exemplar span. An absent or unknown context produces a null exemplar in the memory adapter. Counter methods have no typed context argument.

Factories and recording methods are synchronous. Callers supply finite values, nonnegative counter increments, and valid instrument metadata. Malformed input behavior is unspecified.

Metric attributes use bounded, low-cardinality values. The low-level API does not inspect application meaning or filter sensitive values automatically.

## Disabled adapters

`NOOP_TELEMETRY_CONTEXT` uses one shared frozen span. It preserves callback timing, results, and rejection identity without reading diagnostic payloads.

`NOOP_TELEMETRY_PROPAGATION.inject()` returns `undefined`. Its `extract()` returns `NOOP_TELEMETRY_CONTEXT`. Neither method inspects its arguments.

`NOOP_TELEMETRY_METRICS` returns shared frozen instruments. Their methods inspect and retain no arguments.

## Memory adapter

`InMemoryTelemetryContext` implements `TelemetryContext`, `TelemetryPropagation`, `TelemetryMetrics`, and `TelemetryStore`. Each instance creates a UUID scope with `crypto.randomUUID()`. Span IDs start at one and increase within that scope.

The adapter's carrier uses `tome-memory-scope`, `tome-memory-span`, and `tome-memory-trace`. These keys belong to this codec. Other adapters may use another encoding. Extraction requires nonempty strings for all three fields and does not impose a UUID or numeric format on external identities.

A same-scope carrier with a positive safe decimal span ID produces a numeric local parent ID. A different scope retains the parent carrier with a null local parent ID. Extracted contexts remain valid after the original span settles. They can record continuation under the saved identity. Calling `startSpan()` on the settled span object itself remains inert for recording.

`getSpans()` returns detached `RecordedTelemetrySpan` records in start order:

- Numeric `id` and nullable local `parentId`.
- Carrier-shaped `context` and nullable `parentContext`.
- Ordered `links`, `events`, and merged `attributes`.
- Current `status` and `settled` flag.
- An `endSequence` assigned on settlement.

Roots have null parent fields. Remote children have a null `parentId` and non-null `parentContext`. `RecordedTelemetryEvent` contains `name` and copied `attributes`. `RecordedTelemetryLink` contains a target carrier and copied `attributes`.

`getMetrics()` returns detached `RecordedTelemetryMeasurement` records in call order. Each record contains `kind`, `name`, optional instrument metadata, `value`, copied `attributes`, and a nullable exemplar `context`. The adapter keeps a measurement log, not aggregated counters or histogram buckets.

Stored snapshots include wall-clock start and end times. Event times are relative to span start and use a monotonic clock. Normalized `getSpans()` results omit these timing fields. The memory adapter has no storage bound or flush operation. Applications own the recording scope's lifetime.

`telemetryNow()` adds monotonic elapsed time to a wall-clock origin and rounds to microseconds. It keeps that origin while the result is within ten milliseconds of `Date.now()`. A larger difference resets the origin to follow the wall clock.

## SQLite adapter

`new SqliteTelemetryContext(path, options?)` opens a dedicated SQLite file or `:memory:` on Node. It shares the memory adapter's span lifecycle and carrier format. Use the [stored queries](#stored-queries) to read detached results. Recording a span or measurement queues data without accessing SQLite. A timer flushes every second and lets Node exit when no other work remains. Call `flush()` before handing off to another reader. Each query flushes local pending rows first.

- `maxPending` defaults to 4,096. This allows up to 4,096 queued spans and a separate 4,096 combinations of metric series and interval. A full queue drops new spans or series. Existing series still accumulate measurements. `droppedSpans` and `droppedMeasurements` count losses from these limits since opening. Choose a positive safe integer and keep event counts and attribute sizes small.
- `retentionMs` defaults to seven days. Choose a positive safe integer. Cleanup runs on open, on writes and at least once a minute while idle. It removes spans by end time and removes fully expired ten-second metric intervals. A trace can outlive some of its spans.
- `onError` receives automatic flush failures. A failed transaction leaves the batch queued for retry. If SQLite has already rolled the transaction back, the recorder reports the original write error. Explicit flushes and queries surface database errors to the caller. Uncommitted rows can be lost if the process stops.

`ingest({ spans, metrics })` accepts either or both arrays of trusted `StoredSpan` and `StoredMetric` records. It snapshots inputs before returning. The first retained span with each global ID wins. Metric imports are additive, so send each batch once. Measurements aggregate by ten-second interval, name, kind, unit and exact attributes, independent of attribute order. Partial flushes merge count, sum, minimum and maximum. The store omits histogram boundaries and exemplars.

`close()` flushes and releases the connection even on failure. Call `flush()` before closing if you need to retry a failed write. Repeated closes have no effect. The adapter also supports `using`. After closing, queries and imports fail. Instrumented callbacks still run without writing data.

The caller owns the file, access controls and input redaction. The store saves all supplied data in plain text, including error names and messages. Use a dedicated private directory and never record credentials or raw user inputs.

## Schemas

`TelemetrySchemaDefinition` contains a version, span definitions, and optional metric definitions. `defineTelemetrySchema()` returns its argument unchanged. Schemas are serializable data and perform no runtime validation.

A span definition contains its description, parent rule, start attributes, end attributes, optional events, and status description. Parent rules are `any`, `root_or_external`, or `spans` with a list of names. They describe intent and are not enforced by the adapter.

Start and event attributes declare whether they are required. End attributes are optional. Both sets occupy the same recorded attribute bag. End attributes may be written any time before settlement.

Attribute metadata contains a description and optional sensitivity, cardinality, and examples. Scalars can declare `values`; arrays can declare `elementValues`. These declarations constrain inferred TypeScript types.

`createTypedSpanStarter(context, schemas)` constrains span names, attributes, and events. Its callback receives a schema-specific span and a child starter bound to that span. It rejects duplicate literal names, unknown keys, missing required attributes, invalid closed-set values, and undeclared events at compile time. Narrow union-valued names before selecting their attributes. The helper does not inspect or retain schemas at runtime.

`TelemetryMetricDefinition` declares its description, kind, attributes, optional unit, and histogram boundaries. Only histograms declare boundaries. Metric attributes permit `cardinality: "low"` and reject `"high"`.

`createTypedMetrics(adapter, schemas)` constrains instrument names, kinds, and measurement arguments at compile time. It collects definitions at runtime and forwards the selected definition to each factory. It retains that metadata and does not validate measurement attributes at runtime.

```ts
import { createTypedMetrics, defineTelemetrySchema, InMemoryTelemetryContext } from "@tome/telemetry";

const schema = defineTelemetrySchema({
	version: 1,
	spans: {},
	metrics: {
		completed: {
			kind: "counter",
			description: "Completed operations",
			attributes: {
				result: { type: "string", values: ["ok", "error"], required: true, description: "Outcome" },
			},
		},
	},
});
const adapter = new InMemoryTelemetryContext();
createTypedMetrics(adapter, [schema]).counter("completed").add(1, { result: "ok" });
const [measurement] = adapter.getMetrics();
if (!measurement) throw new Error("Missing completion count");
console.log(measurement.value);
```

```text
1
```

Schema type helpers include `TelemetrySchemaSpanName`, `TelemetrySchemaSpanStartAttributes`, `TelemetrySchemaSpanEndAttributes`, `TelemetrySchemaSpanEventName`, `TelemetrySchemaSpanEventAttributes`, `SchemaTelemetrySpan`, `TelemetrySchemaSpanUnion`, and `TypedSpanStarter`.

Attribute helpers are `InferStartAttributes`, `InferOptionalAttributes`, `InferEventAttributes`, `InferRequiredAndOptionalAttributes`, and `ExactTelemetryAttributes`. Metric views are `SchemaTelemetryCounter`, `SchemaTelemetryHistogram`, and `TypedTelemetryMetrics`.

## Adapter tests

`createTelemetryAdapterConformance(factory)` returns grouped cases. Each case uses a fresh `TelemetryAdapterFixture` with `context` and `getSpans()`. The multi-hop propagation case uses three fixtures at once for the sender, receiver and worker. The suite disposes every fixture asynchronously.

Optional `propagation` enables JSON, fallback, and multi-hop checks. Optional `metrics` requires `getMetrics()` and enables ordered measurement, exemplar, and input-copy checks. All fixtures check links and span lifecycle behavior.

The suite checks result preservation, rejection identity, status precedence, recording order, post-settlement behavior, parent relationships, and links. `TelemetryAdapterFixtureFactory` and `TelemetryAdapterConformanceCase` describe factories and cases. Snapshot readers may flush their backend before returning.

## Stored queries

`getTrace(traceId)` returns settled spans ordered by start time, then numeric local span ID. `findTraces(query?)` groups settled spans by trace ID. Supply a positive safe integer for the page size. It defaults to 20. An invalid page size or malformed continuation cursor rejects the query with a `TypeError`. Traces are ordered by earliest start time descending, then trace ID ascending. Trace IDs use ordinal string ordering. A continuation cursor preserves that order. Keep query filters unchanged across pages.

Name and inclusive start-time filters use the earliest span. `errors: true` matches an error anywhere in the trace. Attribute equalities must all match the same span and distinguish booleans from numbers. Returned data is detached from the recorder.

Queries do not wait for running spans. A finished child can appear before its parent finishes. Later queries can include that parent and use its earlier start time. Each request reads the records available at that time, so late completion or retention can change page boundaries.

`findMetrics(query)` selects a metric name, inclusive interval bounds and optional scalar attribute equalities. The memory adapter returns count-one rows, with each measurement assigned to a ten-second interval. Other adapters can aggregate count, sum, minimum and maximum.

`renderTrace(spans)` renders a chronological forest. Missing parents become roots. Duplicate global span IDs are merged. Events and cross-trace links appear beneath their span; links are printed without following them.
