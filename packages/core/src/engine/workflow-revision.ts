import { isEngineKey } from "./run-record.ts";
import type { WorkflowDefinition } from "./durable-engine.ts";

const fingerprints = new WeakMap<WorkflowDefinition["run"], Promise<string>>();

/** Identity recorded at admission, before any workflow code runs. */
export function workflowRevision(definition: WorkflowDefinition): Promise<string> {
	if (definition.revision !== undefined) return Promise.resolve(`id:${definition.revision}`);
	let fingerprint = fingerprints.get(definition.run);
	if (!fingerprint) {
		const source = new TextEncoder().encode(Function.prototype.toString.call(definition.run));
		fingerprint = crypto.subtle
			.digest("SHA-256", source)
			.then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
		fingerprints.set(definition.run, fingerprint);
	}
	return fingerprint;
}

/** Validate a replay branch before an adapter reads or writes its journal. */
export function workflowVersionGate(workflow: string, changeId: string, min: number, max: number) {
	if (!isEngineKey(changeId)) throw new Error("Workflow version changeId must be non-empty Unicode text without NUL");
	if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || min > max) {
		throw new Error(`Invalid workflow version range [${min}, ${max}] for "${changeId}"`);
	}
	function check(value: unknown, source: "recorded" | "selected"): number {
		if (typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max) return value;
		throw Object.assign(
			new Error(
				`Workflow ${workflow} version gate "${changeId}" ${source} v${String(value)}, outside supported range [${min}, ${max}]`,
			),
			{ code: "WORKFLOW_VERSION_MISMATCH" },
		);
	}
	return {
		key: `version:${changeId}`,
		read: (value: unknown) => check(value, "recorded"),
		select: (sameRevision: boolean) => check(sameRevision ? max : 1, "selected"),
	};
}
