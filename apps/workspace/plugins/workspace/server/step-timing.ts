import { createHash } from "node:crypto";
import type { StepTiming } from "@tome/shared";
import { createSpanReporter, type TelemetryContext } from "@tome/telemetry";

export function stepActivity(activity: unknown): StepTiming["activity"] {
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

export function timingKey(value: string) {
	return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

export function stepTelemetry(
	current: () => number,
	record: (epoch: number, entry: StepTiming) => void,
): TelemetryContext {
	return createSpanReporter({
		epoch: current,
		report(epoch, event) {
			const { name, attributes } = event;
			if (name !== "tome.agent.step" && name !== "tome.agent.submit") return;
			const submit = name === "tome.agent.submit";
			const run = attributes["run.id"];
			const step = submit ? "submit" : attributes["step.key"];
			const attempt = submit ? 1 : attributes.attempt;
			if (typeof run !== "string" || typeof step !== "string" || typeof attempt !== "number") return;
			record(epoch, {
				run: timingKey(run),
				step: timingKey(step),
				trace: timingKey(event.trace),
				span: timingKey(event.id),
				...(event.parent ? { parent: timingKey(event.parent) } : {}),
				activity: submit ? "Submit" : stepActivity(attributes.activity),
				attempt,
				elapsedMs: event.elapsedMs,
				at: event.at,
				outcome: event.outcome,
			});
		},
		onError() {
			process.emitWarning("Could not deliver an agent timing.");
		},
	});
}
