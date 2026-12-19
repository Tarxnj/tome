import {
	context,
	metrics,
	propagation,
	ROOT_CONTEXT,
	SpanStatusCode,
	trace,
	type Attributes,
	type Context,
	type Link,
	type Meter,
	type Tracer,
} from "@opentelemetry/api";
import type {
	SpanAttributes,
	SpanLink,
	TelemetryContext,
	TelemetryMetrics,
	TelemetryPropagation,
	TelemetrySpan,
} from "./index.ts";

function attributes(values?: SpanAttributes): Attributes {
	const result: Attributes = {};
	for (const [key, value] of Object.entries(values ?? {})) {
		if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") result[key] = value;
		else if (value !== undefined) result[key] = value.slice();
	}
	return result;
}

/** Route tome instrumentation through the application's OpenTelemetry SDK and exporters. */
export function createOpenTelemetry(options: { tracer?: Tracer; meter?: Meter } = {}): TelemetryContext {
	const tracer = options.tracer ?? trace.getTracer("tome");
	const meter = options.meter ?? metrics.getMeter("tome");
	const contexts = new WeakMap<TelemetryContext, Context>();
	const resolve = (value?: TelemetryContext) => (value && contexts.get(value)) ?? context.active();
	const instruments: TelemetryMetrics = {
		counter(name, opts) {
			const instrument = meter.createCounter(name, opts);
			return { add: (n, atts) => instrument.add(n, attributes(atts)) };
		},
		upDownCounter(name, opts) {
			const instrument = meter.createUpDownCounter(name, opts);
			return { add: (n, atts) => instrument.add(n, attributes(atts)) };
		},
		histogram(name, opts) {
			const instrument = meter.createHistogram(name, {
				...(opts?.unit === undefined ? {} : { unit: opts.unit }),
				...(opts?.description === undefined ? {} : { description: opts.description }),
				...(opts?.boundaries ? { advice: { explicitBucketBoundaries: [...opts.boundaries] } } : {}),
			});
			return { record: (n, atts, ctx) => instrument.record(n, attributes(atts), resolve(ctx)) };
		},
	};
	const carrier: TelemetryPropagation = {
		inject(source) {
			const result: Record<string, string> = {};
			propagation.inject(resolve(source), result);
			return Object.keys(result).length ? result : undefined;
		},
		extract(values) {
			return wrap(propagation.extract(ROOT_CONTEXT, values ?? {}));
		},
	};
	function link(input: SpanLink): Link[] {
		const target = trace.getSpanContext(resolve(input.context));
		return target ? [{ context: target, attributes: attributes(input.attributes) }] : [];
	}
	function wrap(parent?: Context): TelemetryContext {
		const target: TelemetryContext = {
			metrics: instruments,
			propagation: carrier,
			async startSpan(opts, callback) {
				const base = parent ?? context.active();
				const span = tracer.startSpan(
					opts.name,
					{ attributes: attributes(opts.attributes), ...(opts.links ? { links: opts.links.flatMap(link) } : {}) },
					base,
				);
				const active = trace.setSpan(base, span);
				let explicit = false;
				const child: TelemetrySpan = {
					...wrap(active),
					addLink(input) {
						for (const item of link(input)) span.addLink(item);
					},
					addEvent(name, values) {
						span.addEvent(name, attributes(values));
					},
					setAttributes(values) {
						span.setAttributes(attributes(values));
					},
					setStatus(value) {
						explicit = true;
						span.setStatus(
							value.status === "ok"
								? { code: SpanStatusCode.OK }
								: { code: SpanStatusCode.ERROR, ...(value.error ? { message: value.error.message } : {}) },
						);
					},
				};
				contexts.set(child, active);
				try {
					const value = await context.with(active, () => callback(child));
					if (!explicit) span.setStatus({ code: SpanStatusCode.OK });
					return value;
				} catch (error) {
					if (error instanceof Error) span.recordException(error);
					if (!explicit)
						span.setStatus({
							code: SpanStatusCode.ERROR,
							message: error instanceof Error ? error.message : String(error),
						});
					throw error;
				} finally {
					span.end();
				}
			},
		};
		if (parent) contexts.set(target, parent);
		return target;
	}
	return wrap();
}
