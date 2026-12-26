import { snapshotSignalWait } from "@tome/core/engine";
import type {
	GateSleep,
	ToolExecutionApi,
	ToolExecutionResult,
	ToolPark,
	ToolRegistration,
} from "../tools/tool-execution.ts";

/** Tracks suspension requests produced by the original tool during a wrapped execution. */
export const parkOrigins = Symbol("tome.tool.parkOrigins");
/** Execution context that can record the origin of a suspension request. */
export type ParkCarrier = { readonly [parkOrigins]?: Set<ToolPark<unknown>> };
const wrappedTools = new WeakSet<ToolRegistration>();

/** Distinguish a request to suspend execution from a completed tool result. */
export function isToolPark<D, C, Output>(value: ToolExecutionResult<D, Output> | ToolPark<C>): value is ToolPark<C> {
	return value.kind !== undefined;
}

export function readToolSleep(sleep: GateSleep): GateSleep | string {
	if (!sleep || typeof sleep !== "object") return "requires a sleep object";
	const { until, signals } = sleep;
	if (until !== undefined && !Number.isFinite(until)) return "requires a finite timestamp";
	if (until === undefined && !signals?.length) return "requires until or at least one signal";
	try {
		return {
			...(until === undefined ? {} : { until }),
			...(signals === undefined ? {} : { signals: snapshotSignalWait("tool", signals).subscriptions }),
		};
	} catch {
		return "requires an array of signal and key pairs";
	}
}

/** Return the reason a suspension cannot be accepted, or undefined for a valid request. */
export function invalidPark(tool: ToolRegistration, value: ToolPark<unknown>, api: ParkCarrier): string | undefined {
	const kind: unknown = value.kind;
	if (kind !== "sleep" && kind !== "wait") return `a park's kind is sleep or wait, not ${String(kind)}`;
	for (const key of ["output", "structuredOutput", "isError", "details", "diagnostics", "usage", "control"]) {
		if (key in value) return `a park has no result field, but this one has ${key}`;
	}
	if (value.kind === "sleep") {
		const sleep = readToolSleep(value);
		if (typeof sleep === "string") return `a sleep park ${sleep}`;
	} else {
		const { policy, until, runIds, cancelRemaining } = value;
		if (policy !== undefined && policy !== "any" && policy !== "allSettled" && policy !== "failFast")
			return "unknown child wait policy";
		if (until !== undefined && (policy !== "any" || !Number.isSafeInteger(until)))
			return "a wait deadline requires policy any and an integer timestamp";
		if (!Array.isArray(runIds) || runIds.length === 0) return "a wait park requires at least one runId";
		const ids = new Set<string>();
		for (const runId of runIds) {
			if (typeof runId !== "string" || !runId.trim()) return "a wait park requires nonempty runIds";
			if (ids.has(runId)) return "duplicate runIds in a wait park";
			ids.add(runId);
		}
		if (cancelRemaining !== undefined && typeof cancelRemaining !== "boolean")
			return "cancelRemaining must be a boolean";
	}
	if (wrappedTools.has(tool) && !api[parkOrigins]?.has(value)) {
		return "a wrapper returned a park its base did not return";
	}
	return undefined;
}

/** Apply a tool wrapper while preserving the origin of suspension requests. */
export function wrapExecution<T extends ToolRegistration>(tool: T, wrap: (base: T) => T): T {
	const base: T = wrappedTools.has(tool)
		? tool
		: {
				...tool,
				async execute(args, api: ToolExecutionApi & ParkCarrier, context) {
					const value = await tool.execute(args, api, context);
					if (isToolPark(value)) api[parkOrigins]?.add(value);
					return value;
				},
			};
	const composite = wrap(base);
	wrappedTools.add(composite);
	return composite;
}
