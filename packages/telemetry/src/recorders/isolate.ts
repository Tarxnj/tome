import type {
	SpanLink,
	SpanOptions,
	TelemetryContext,
	TelemetrySpan,
	TelemetryMetrics,
	TelemetryPropagation,
} from "../index.ts";
import { notifyObserver } from "../observer.ts";
import { NOOP_TELEMETRY_CONTEXT } from "./noop.ts";

/** Keep adapter failures separate from the result of the operation being traced. */
export function isolateTelemetry(
	source: TelemetryContext,
	onFailure: (error: unknown, operation: string) => void,
): TelemetryContext {
	if (source === NOOP_TELEMETRY_CONTEXT) return source;
	const originals = new WeakMap<TelemetryContext, TelemetryContext>();
	const meters = new WeakMap<TelemetryMetrics, TelemetryMetrics>();
	const carriers = new WeakMap<TelemetryPropagation, TelemetryPropagation>();
	const raw = (value: TelemetryContext) => originals.get(value) ?? value;
	const link = (input: SpanLink): SpanLink => ({ ...input, context: raw(input.context) });
	function failed(error: unknown, operation: string) {
		notifyObserver(() => onFailure(error, operation));
	}
	function record(operation: string, write: () => unknown) {
		notifyObserver(write, (error) => onFailure(error, operation));
	}
	function observe<T>(operation: string, call: () => T): T | undefined {
		try {
			return call();
		} catch (error) {
			failed(error, operation);
			return undefined;
		}
	}
	function protectMetrics(metrics: TelemetryMetrics) {
		const known = meters.get(metrics);
		if (known) return known;
		const instrument =
			(kind: "counter" | "upDownCounter"): TelemetryMetrics["counter"] =>
			(name, options) => {
				const counter = observe(kind, () => metrics[kind](name, options));
				return { add: (value, attrs) => record("add", () => counter?.add(value, attrs)) };
			};
		const wrapper: TelemetryMetrics = {
			counter: instrument("counter"),
			upDownCounter: instrument("upDownCounter"),
			histogram(name, options) {
				const histogram = observe("histogram", () => metrics.histogram(name, options));
				return {
					record: (value, attrs, ctx) => record("record", () => histogram?.record(value, attrs, ctx && raw(ctx))),
				};
			},
		};
		meters.set(metrics, wrapper);
		return wrapper;
	}
	function protectCarrier(parent: TelemetryPropagation) {
		const known = carriers.get(parent);
		if (known) return known;
		const wrapper: TelemetryPropagation = {
			inject: (context) => observe("inject", () => parent.inject(raw(context))),
			extract: (carrier) => observe("extract", () => scope(parent.extract(carrier))) ?? root,
		};
		carriers.set(parent, wrapper);
		return wrapper;
	}
	function scope(parent: TelemetryContext): TelemetryContext {
		const metrics = observe("metrics", () => parent.metrics);
		const propagation = observe("propagation", () => parent.propagation);
		const wrapper: TelemetryContext = {
			...(metrics && { metrics: protectMetrics(metrics) }),
			...(propagation && { propagation: protectCarrier(propagation) }),
			async startSpan<T>(info: SpanOptions, callback: (span: TelemetrySpan) => T | Promise<T>): Promise<T> {
				// A driver can fail on entry or after starting the callback. Never start the work twice.
				let work: Promise<T> | undefined;
				const run = async (span: TelemetrySpan) => callback(protectSpan(span));
				const invoke = (span: TelemetrySpan) => {
					if (work) return work;
					const pending = Promise.withResolvers<T>();
					work = pending.promise;
					// A driver may defer its own result without awaiting the callback.
					void work.catch(() => {});
					pending.resolve(run(span));
					return work;
				};
				try {
					await parent.startSpan(info.links ? { ...info, links: info.links.map(link) } : info, invoke);
				} catch (error) {
					// Re-throw the original callback error before reporting any adapter failure.
					if (work) await work;
					failed(error, "startSpan");
				}
				return work ?? invoke(NOOP_TELEMETRY_CONTEXT);
			},
		};
		originals.set(wrapper, parent);
		return wrapper;
	}
	function protectSpan(span: TelemetrySpan): TelemetrySpan {
		const wrapper: TelemetrySpan = {
			...scope(span),
			setStatus: (status) => record("setStatus", () => span.setStatus(status)),
			setAttributes: (values) => record("setAttributes", () => span.setAttributes(values)),
			addEvent: (name, values) => record("addEvent", () => span.addEvent(name, values)),
			addLink: (target) => record("addLink", () => span.addLink(link(target))),
		};
		originals.set(wrapper, span);
		return wrapper;
	}
	const root = scope(source);
	return root;
}
