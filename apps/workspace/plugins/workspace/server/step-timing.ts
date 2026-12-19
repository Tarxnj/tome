import { createHash } from "node:crypto";
import type { StepTiming } from "@tome/shared";
import { NOOP_TELEMETRY_CONTEXT, type TelemetryContext } from "@tome/telemetry";

function label(activity: unknown): StepTiming["activity"] {
	switch (activity) {
		case "turn.callModel":
			return "Model";
		case "turn.prepare":
			return "Prepare";
		case "tool.exec":
		case "tool.nestedExec":
			return "Tool";
		case "tool.gate":
		case "tool.nestedGate":
			return "Tool access";
		case "turn.pollDeferred":
			return "Wait for model";
		case "turn.drainBoundary":
			return "Read queue";
		case "signal.checkBuffered":
			return "Check signals";
		case "turn.onYield":
			return "Yield";
		case "turn.settleRun":
			return "Save result";
		case "turn.afterRun":
			return "After run";
		case "tool.afterTools":
			return "After tools";
		case "tool.cancel":
		case "tool.nestedCancel":
		case "tool.cancelRuns":
		case "turn.abortCleanup":
		case "turn.cancelDeferred":
			return "Cancel";
		case "compaction.select":
			return "Choose context";
		case "compaction.summarize":
			return "Summarize";
		case "compaction.commit":
			return "Save summary";
		case "compaction.fail":
			return "Summary cleanup";
		case "turn.finishRun":
			return "Finish";
		default:
			return "Agent step";
	}
}

function opaque(value: string) {
	return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

export function stepTelemetry(
	current: () => number,
	record: (epoch: number, entry: StepTiming) => void,
): TelemetryContext {
	return {
		async startSpan(options, callback) {
			const epoch = current();
			const { attributes } = options;
			const run = attributes?.["run.id"],
				step = attributes?.["step.key"],
				attempt = attributes?.attempt;
			if (
				!epoch ||
				options.name !== "tome.agent.step" ||
				typeof run !== "string" ||
				typeof step !== "string" ||
				typeof attempt !== "number"
			)
				return NOOP_TELEMETRY_CONTEXT.startSpan(options, callback);
			const start = performance.now();
			let failed = false;
			try {
				return await callback({
					...NOOP_TELEMETRY_CONTEXT,
					setStatus(status) {
						failed = status.status === "error";
					},
				});
			} catch (error) {
				failed = true;
				throw error;
			} finally {
				if (current() === epoch) {
					try {
						record(epoch, {
							run: opaque(run),
							step: opaque(step),
							activity: label(attributes?.activity),
							attempt,
							elapsedMs: Math.round(performance.now() - start),
							at: Date.now(),
							outcome: failed ? "error" : "ok",
						});
					} catch {
						process.emitWarning("Could not deliver an agent timing.");
					}
				}
			}
		},
	};
}
