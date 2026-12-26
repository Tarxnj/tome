import {
	context,
	metrics,
	propagation,
	ROOT_CONTEXT,
	SpanStatusCode,
	trace,
	type Context,
	type Counter,
	type Link,
	type Meter,
	type Tracer,
} from "@opentelemetry/api";
import type {
	SpanLink,
	TelemetryContext,
	TelemetryCounter,
	TelemetryMetrics,
	TelemetryPropagation,
	TelemetrySpan,
} from "./index.ts";
import { inactiveSpan } from "./recorders/noop.ts";
import { attributes } from "./recorders/attributes.ts";

// Isolate SDK failures without wrapping the application callback or its input getters.
function attempt<T>(operation: () => T): T | undefined {
	try {
		return operation();
	} catch {
		return undefined;
	}
}

// The context manager can throw on entry or on exit. Keep the callback's own promise either way.
function withContext<T>(active: Context, callback: () => T | Promise<T>) {
	const result = Promise.withResolvers<T>();
	let started = false;
	const run = async () => callback();
	function start() {
		if (!started) {
			started = true;
			result.resolve(run());
		}
		return result.promise;
	}
	attempt(() => context.with(active, start));
	return start();
}

function counter(create: () => Counter | undefined): TelemetryCounter {
	const instrument = attempt(create);
	return {
		add(value, values) {
			const labels = attributes(values);
			attempt(() => instrument?.add(value, labels));
		},
	};
}

/** Route tome instrumentation through the application's OpenTelemetry SDK and exporters. */
export function createOpenTelemetry(options: { tracer?: Tracer; meter?: Meter } = {}): TelemetryContext {
	const tracer = options.tracer ?? attempt(() => trace.getTracer("tome"));
	const meter = options.meter ?? attempt(() => metrics.getMeter("tome"));
	const contexts = new WeakMap<TelemetryContext, Context>();

	const instruments: TelemetryMetrics = {
		counter: (name, opts) => counter(() => meter?.createCounter(name, opts)),
		upDownCounter: (name, opts) => counter(() => meter?.createUpDownCounter(name, opts)),
		histogram(name, opts) {
			const config = {
				...(opts?.unit === undefined ? {} : { unit: opts.unit }),
				...(opts?.description === undefined ? {} : { description: opts.description }),
				...(opts?.boundaries ? { advice: { explicitBucketBoundaries: [...opts.boundaries] } } : {}),
			};
			const instrument = attempt(() => meter?.createHistogram(name, config));
			return {
				record(value, values, ctx) {
					const labels = attributes(values);
					attempt(() =>
						instrument?.record(value, labels, ctx ? (contexts.get(ctx) ?? ROOT_CONTEXT) : context.active()),
					);
				},
			};
		},
	};
	const carrier: TelemetryPropagation = {
		inject(source) {
			const known = contexts.get(source);
			if (!known) return undefined;
			const result: Record<string, string> = {};
			return attempt(() => {
				propagation.inject(known, result);
				return Object.keys(result).length ? result : undefined;
			});
		},
		extract(values) {
			const copy = { ...values };
			return wrap(attempt(() => propagation.extract(ROOT_CONTEXT, copy)) ?? ROOT_CONTEXT);
		},
	};
	function link(input: SpanLink): Link[] {
		const known = contexts.get(input.context);
		const target = known && attempt(() => trace.getSpanContext(known));
		return target ? [{ context: target, attributes: attributes(input.attributes) }] : [];
	}
	const inactive = inactiveSpan(instruments, carrier);
	function wrap(parent?: Context, ended?: () => boolean): TelemetryContext {
		const target: TelemetryContext = {
			metrics: instruments,
			propagation: carrier,
			async startSpan(opts, callback) {
				if (ended?.()) return inactive.startSpan(opts, callback);
				const base = parent ?? attempt(() => context.active()) ?? ROOT_CONTEXT;
				const name = opts.name;
				const config = {
					attributes: attributes(opts.attributes),
					...(opts.links ? { links: opts.links.flatMap(link) } : {}),
				};
				const span = attempt(() => tracer?.startSpan(name, config, base));
				if (!span) return inactive.startSpan(opts, callback);
				const active = attempt(() => trace.setSpan(base, span));
				if (!active) {
					attempt(() => span.end());
					return inactive.startSpan(opts, callback);
				}
				let explicit = false;
				let settled = false;
				const child: TelemetrySpan = {
					...wrap(active, () => settled),
					addLink(input) {
						if (settled) return;
						for (const item of link(input)) attempt(() => span.addLink(item));
					},
					addEvent(name, values) {
						if (settled) return;
						const labels = attributes(values);
						attempt(() => span.addEvent(name, labels));
					},
					setAttributes(values) {
						if (settled) return;
						const labels = attributes(values);
						attempt(() => span.setAttributes(labels));
					},
					setStatus(value) {
						if (settled) return;
						const status =
							value.status === "ok"
								? { code: SpanStatusCode.OK }
								: { code: SpanStatusCode.ERROR, ...(value.error ? { message: value.error.message } : {}) };
						attempt(() => {
							span.setStatus(status);
							explicit = true;
						});
					},
				};
				contexts.set(child, active);
				try {
					const value = await withContext(active, () => callback(child));
					if (!explicit) attempt(() => span.setStatus({ code: SpanStatusCode.OK }));
					return value;
				} catch (error) {
					attempt(() => {
						if (error instanceof Error) span.recordException(error);
					});
					if (!explicit) {
						const message = attempt(() => (error instanceof Error ? error.message : String(error)));
						attempt(() =>
							span.setStatus({ code: SpanStatusCode.ERROR, ...(message !== undefined && { message }) }),
						);
					}
					throw error;
				} finally {
					settled = true;
					attempt(() => span.end());
				}
			},
		};
		if (parent) contexts.set(target, parent);
		return target;
	}
	return wrap();
}
