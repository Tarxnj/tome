import type { TelemetryPropagation, TelemetrySpan } from "../index.ts";
import type { TelemetryCounter, TelemetryHistogram, TelemetryMetrics } from "../metrics.ts";

export const NOOP_TELEMETRY_PROPAGATION: TelemetryPropagation = Object.freeze({
	inject: () => undefined,
	extract: () => NOOP_TELEMETRY_CONTEXT,
});
const counter: TelemetryCounter = Object.freeze({ add() {} });
const histogram: TelemetryHistogram = Object.freeze({ record() {} });
export const NOOP_TELEMETRY_METRICS: TelemetryMetrics = Object.freeze({
	counter: () => counter,
	upDownCounter: () => counter,
	histogram: () => histogram,
});
export function inactiveSpan(metrics: TelemetryMetrics | undefined, propagation: TelemetryPropagation): TelemetrySpan {
	const span: TelemetrySpan = Object.freeze<TelemetrySpan>({
		...(metrics && { metrics }),
		propagation,
		async startSpan(_options, callback) {
			return callback(span);
		},
		addLink() {},
		addEvent() {},
		setAttributes() {},
		setStatus() {},
	});
	return span;
}
export const NOOP_TELEMETRY_CONTEXT: TelemetrySpan = inactiveSpan(NOOP_TELEMETRY_METRICS, NOOP_TELEMETRY_PROPAGATION);
