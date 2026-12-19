import type { Context } from "@tome/core/context";
import { copyJson, type JsonObject } from "@tome/core/json";
import type { NestedToolGateResult } from "../execution/workflow-steps.ts";
import type { ActivityHost } from "../runtime/activity-host.ts";
import type { ToolDiagnostic, ToolRegistration } from "./tool-execution.ts";

export function gateMemoKey(runId: string, step: string): string {
	return `nested-gate-done:${runId}:${step}`;
}

export async function nestedSubject(
	host: ActivityHost,
	tool: ToolRegistration,
	runId: string,
	intent: { arguments: JsonObject; gate?: unknown },
	diagnostics: ToolDiagnostic[],
	context: Context,
): Promise<JsonObject | undefined> {
	if (!tool.subject) return;
	let args = intent.arguments;
	// Only the final allowed round records the arguments used after a suspended gate.
	if (intent.gate) {
		for (let round = 0; ; round++) {
			const decision = await host.store.getMemo<NestedToolGateResult>(gateMemoKey(runId, `gate:${round}`), context);
			if (!decision || decision.kind === "blocked") return;
			if (decision.kind === "allow") {
				args = decision.args;
				break;
			}
		}
	}
	try {
		const subject = copyJson(tool.subject(copyJson(args) as JsonObject), { omitUndefinedProperties: true });
		if (!subject || typeof subject !== "object" || Array.isArray(subject)) throw new TypeError("Expected an object");
		if (JSON.stringify(subject).length > 1024) throw new RangeError("Subject exceeds 1,024 characters");
		return subject;
	} catch (error) {
		diagnostics.push({
			severity: "warn",
			code: "subject_dropped",
			message: `Could not display the target of ${tool.name}.`,
		});
		host.report(error, { kind: "extension_error", hook: "subject" }, context);
		return undefined;
	}
}
