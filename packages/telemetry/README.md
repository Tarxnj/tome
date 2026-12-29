# @tome/telemetry

Explicit spans, diagnostic context, and measurements for agent applications. The package includes in-memory and SQLite recorders, disabled adapters, typed schemas and adapter tests. Applications own export, sampling, and storage policy.

## Install and choose an entry

Use a tome workspace or install the local `@tome/telemetry` release tarball. The framework runtime starts with recording disabled. The workspace records step timings when its owner enables local diagnostics. Conversation history and token usage remain available independently.

The base package has no required npm dependencies. Only the OpenTelemetry adapter needs the optional `@opentelemetry/api` peer. The package declares Node.js `>=22.19.0 <26 || >=26.15.1`. Its root and text renderer also work on hosts with standard JavaScript timing APIs and `crypto.randomUUID()`. The conformance runner needs Node assertions.

| Entry point                     | Use                                                                       |
| ------------------------------- | ------------------------------------------------------------------------- |
| `@tome/telemetry`               | Record local spans and metrics, define schemas, or use disabled adapters. |
| `@tome/telemetry/render`        | Format stored spans as text with `renderTrace()`.                         |
| `@tome/telemetry/sqlite`        | Keep [queryable traces and metric intervals](#record-in-sqlite) on Node.  |
| `@tome/telemetry/conformance`   | Test a custom adapter against the package contract.                       |
| `@tome/telemetry/opentelemetry` | Connect to an [application-managed SDK](#opentelemetry-export).           |

## Protect application work

`createRuntime` isolates the telemetry adapter you pass in. Failed recording operations reach `onReport` as host errors. A driver that throws after submitting an input cannot use that failure to resubmit it.

For a standalone integration, wrap an adapter with `isolateTelemetry(context, (error, operation) => ...)`. The wrapper calls the application operation at most once and preserves its return value or exception. It can run the operation without instrumentation if the adapter fails to start a span. The adapter must still settle its promises. Keep diagnostic exports off the critical path.

For a fire-and-forget listener, import `notifyObserver` from `@tome/telemetry/observer`. It reports thrown errors and rejected promises to an optional error callback. [Delivery behavior](docs/spec.md#passive-notifications)

## Record work

```ts
import { InMemoryTelemetryContext } from "@tome/telemetry";

const telemetry = new InMemoryTelemetryContext();
const duration = telemetry.histogram("load.duration", { unit: "ms" });
await telemetry.startSpan({ name: "load", attributes: { source: "disk" } }, async (span) => {
	span.addEvent("started");
	const count = await span.startSpan({ name: "read" }, () => 2);
	span.setAttributes({ count });
	duration.record(12, {}, span);
});
console.log(JSON.stringify(telemetry.getSpans().map((span) => span.name)));
const [measurement] = telemetry.getMetrics();
if (!measurement) throw new Error("Missing duration");
console.log(measurement.value);
```

```text
["load","read"]
12
```

This records `load` and its child `read`, then prints `12` for the measurement. A callback starts synchronously once. Its returned value or promise controls settlement. Results and rejection values pass through unchanged.

Pass the callback span to nested work. There is no global current span and no public `end()` method. `NOOP_TELEMETRY_CONTEXT` runs the same callbacks without recording.

## Record completed spans locally

`createSpanReporter({ epoch, report, onError })` forwards each finished span to a callback you supply. Return zero from `epoch()` to disable reporting. Change the nonzero generation when clearing a recorder. A span that finishes in a different generation drops its report. `onError` handles reporting failures separately from the observed operation.

The callback receives the name supplied at span creation, timing, outcome, identifiers and a snapshot of the attributes. The last explicit status wins, even if the operation rejects. A child started on a completed span still runs without recording.

The reporter calls your sink immediately. If it returns a promise, a rejected delivery reaches `onError`. Await your own sink’s flush during shutdown. Allowlist fields and limit retention before writing them. The [kit recorder](../kit/README.md#record-local-diagnostics) keeps a bounded history of the events you select. The reporter keeps no completed trace list. Use the reporter's `propagation` with an authenticated transport to continue a trace in another process. A trace identifier conveys no authority.

## Continue work in another process

```ts
import { InMemoryTelemetryContext } from "@tome/telemetry";

const sender = new InMemoryTelemetryContext();
const receiver = new InMemoryTelemetryContext();
const carrier = await sender.startSpan({ name: "submit" }, (span) => sender.inject(span));
if (!carrier) throw new Error("Missing diagnostic carrier");
const received = JSON.parse(JSON.stringify(carrier));
await receiver.extract(received).startSpan({ name: "process" }, () => 42);
const [span] = receiver.getSpans();
if (!span) throw new Error("Missing receiving span");
console.log(span.parentContext !== null);
```

```text
true
```

Only the string-map carrier crosses the boundary. Adapter instances can live in separate processes. Incoming correlation is diagnostic data, not authorization. Use `links` or `span.addLink()` to relate work without changing its parent.

## Define a typed vocabulary

`defineTelemetrySchema()` preserves a schema as ordinary data. `createTypedSpanStarter()` constrains span names, attributes, and events. `createTypedMetrics()` constrains instrument names, kinds, and measurement attributes. These are compile-time checks. The low-level adapters do not validate application schemas.

See the [specification](docs/spec.md) for types, lifecycle rules, propagation, measurement limits, and schema behavior.

## Check an adapter

```ts
import { InMemoryTelemetryContext } from "@tome/telemetry";
import { createTelemetryAdapterConformance } from "@tome/telemetry/conformance";

const cases = createTelemetryAdapterConformance(async () => {
	const context = new InMemoryTelemetryContext();
	return {
		context,
		propagation: context,
		metrics: context,
		getSpans: async () => context.getSpans(),
		getMetrics: async () => context.getMetrics(),
		async [Symbol.asyncDispose]() {},
	};
});
for (const test of cases) await test.run();
```

The conformance subpath uses Node assertions. The root runtime uses no Node-specific imports. The memory adapter requires `crypto.randomUUID()` and retains records until its scope is discarded. It has no automatic flush or storage limit.

## Adapter capabilities

A context can expose optional `metrics` and `propagation` objects. The memory adapter exposes itself for both. Child spans, extracted parents and inactive descendants retain the same objects. Disabled spans expose disabled metrics and propagation. Applications retain the root adapter and pass callback spans to lower-level invocations. A span can therefore keep its adapter alive after settlement; releasing the span remains the caller's responsibility.

## Stored telemetry

`TelemetryStore` reads settled traces and metric intervals. `getTrace(traceId)`
returns one trace. `findTraces()` returns up to 20 traces by default, newest first, with an
opaque continuation cursor. Keep filters unchanged when continuing a page.
Attribute filters must match one span. Start-time and name filters use the earliest
stored span. `findMetrics()` selects a metric name, optional time bounds, and exact
scalar attributes.

`InMemoryTelemetryContext` implements this contract and returns detached data.
Its metric results contain one row per measurement. Applications supply other
recorders through the telemetry interfaces. Import `renderTrace` from
`@tome/telemetry/render`. `renderTrace(spans)` formats a stored
trace as text, including nested spans, events, links, durations, and errors.

Adapters accept trusted typed inputs. Behavior for malformed inputs is unspecified.

## Record in SQLite

Use `SqliteTelemetryContext` to keep completed spans, events, links, errors and measurements across restarts. Pass a dedicated file in a private application directory. This example uses an in-memory SQLite database for one run.

```ts
import { SqliteTelemetryContext } from "@tome/telemetry/sqlite";

const recorder = new SqliteTelemetryContext(":memory:");
try {
	await recorder.startSpan({ name: "refresh" }, (span) => {
		span.addEvent("loaded");
		recorder.counter("items").add(3);
	});
	console.log((await recorder.findTraces({ name: "refresh" })).traces.length);
	console.log((await recorder.findMetrics({ name: "items" }))[0]?.sum);
} finally {
	recorder.close();
}
```

```text
1
3
```

This recorder uses Node's built-in `node:sqlite`. Recording queues data in memory. A timer writes once per second. Queries flush pending data first. Call `close()` on shutdown. Database operations run synchronously on the calling thread. See [buffer limits, retention and failures](docs/spec.md#sqlite-adapter).

Only record data you can store in plain text, including error messages. Remove sensitive fields before recording or importing spans. Choosing this adapter in your application leaves the workspace's opt-in [step timings](../kit/README.md#record-local-diagnostics) unchanged.

## Retention and failures

The memory adapter has no `close()`, flush, sampling, or export loop. Retain one context for the recording scope you need, then release it and all retained spans. For a long-running application, use an adapter with an explicit storage and retention policy instead of accumulating an unbounded memory history.

A thrown or rejected callback propagates the original rejection. The span records an error unless the callback set an explicit status. Inspect `getSpans()` after callbacks settle. A span mutation after settlement does not reopen the span. For cross-process correlation, pass the serialized carrier to `extract()` rather than serializing the adapter object. See the shipped [lifecycle and propagation contracts](docs/spec.md).

[API reference](docs/api.md)

See the [public API by import path](../../docs/api/telemetry/README.md) for all supported entries and signatures.

## OpenTelemetry export

Install `@opentelemetry/api` alongside your application's OpenTelemetry SDK. Configure the SDK with a tracer provider, a meter provider, a propagator and your OTLP exporter. Pass `createOpenTelemetry()` from `@tome/telemetry/opentelemetry` as the runtime's `telemetry` option. You can also pass a tracer and meter explicitly. The adapter forwards spans, parent relationships, links, events, counters and histograms. The application owns SDK flush and shutdown. [OpenTelemetry JavaScript instrumentation](https://opentelemetry.io/docs/languages/js/instrumentation/)
