import type { SpanAttributes, TelemetryContext, TelemetryPropagation, TelemetrySpan } from "../index.ts";
import { notifyObserver } from "../observer.ts";
import { attributes } from "./attributes.ts";
import { inactiveSpan, NOOP_TELEMETRY_CONTEXT, NOOP_TELEMETRY_METRICS } from "./noop.ts";

export type FinishedSpan = {
	readonly trace: string;
	readonly id: string;
	readonly parent?: string;
	readonly name: string;
	readonly attributes: SpanAttributes;
	readonly at: number;
	readonly elapsedMs: number;
	readonly outcome: "ok" | "error";
};
export interface SpanReporterOptions {
	/** A nonzero recording generation. Change it to discard delayed reports after clearing or disabling recording. */
	epoch(): number;
	/** Select and validate the attributes you intend to keep before persisting. */
	report(epoch: number, span: FinishedSpan): void;
	onError?(error: unknown): void;
}
type Position = { trace: string; id: string };
const identifiers = new WeakMap<TelemetryContext, Position>();
function id() {
	return crypto.randomUUID().replaceAll("-", "");
}

/** Stream finished spans to a caller-owned sink without retaining completed traces in memory. */
export function createSpanReporter(
	options: SpanReporterOptions,
): TelemetryContext & { readonly propagation: TelemetryPropagation } {
	const propagation: TelemetryPropagation = {
		inject(context) {
			const position = identifiers.get(context);
			return position ? { "tome.trace": position.trace, "tome.parent": position.id } : undefined;
		},
		extract(carrier) {
			const trace = carrier?.["tome.trace"],
				parent = carrier?.["tome.parent"];
			if (
				typeof trace !== "string" ||
				typeof parent !== "string" ||
				!/^[a-f0-9]{32}$/.test(trace) ||
				!/^[a-f0-9]{32}$/.test(parent)
			)
				return scope();
			const position = { trace, id: parent };
			const context = scope(position);
			identifiers.set(context, position);
			return context;
		},
	};
	const reportError = (error: unknown) => notifyObserver(() => options.onError?.(error));
	const inactive = inactiveSpan(NOOP_TELEMETRY_METRICS, propagation);
	function scope(
		parent?: Position,
		ended?: () => boolean,
	): TelemetryContext & { readonly propagation: TelemetryPropagation } {
		return {
			propagation,
			async startSpan(info, callback) {
				if (ended?.()) return inactive.startSpan(info, callback);
				let epoch: number;
				try {
					epoch = options.epoch();
				} catch (error) {
					reportError(error);
					epoch = 0;
				}
				if (!epoch) return NOOP_TELEMETRY_CONTEXT.startSpan(info, callback);
				const position = { trace: parent?.trace ?? id(), id: id() };
				const start = performance.now();
				const name = info.name;
				let settled = false;
				let outcome: FinishedSpan["outcome"] | undefined;
				let values = attributes(info.attributes);
				const span: TelemetrySpan = {
					...NOOP_TELEMETRY_CONTEXT,
					...scope(position, () => settled),
					setAttributes(next) {
						if (!settled) values = { ...values, ...attributes(next) };
					},
					setStatus(status) {
						if (!settled) outcome = status.status;
					},
				};
				identifiers.set(span, position);
				try {
					return await callback(span);
				} catch (error) {
					outcome ??= "error";
					throw error;
				} finally {
					settled = true;
					notifyObserver(() => {
						if (options.epoch() === epoch)
							return options.report(epoch, {
								...position,
								...(parent ? { parent: parent.id } : {}),
								name,
								attributes: values,
								at: Date.now(),
								elapsedMs: Math.round(performance.now() - start),
								outcome: outcome ?? "ok",
							});
					}, reportError);
				}
			},
		};
	}
	return scope();
}
