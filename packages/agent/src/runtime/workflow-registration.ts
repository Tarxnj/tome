import { registerWorkflowDefinitions, type ActivityMap, type WorkflowDefinition } from "@tome/core/engine";
import type { Extension } from "../extensions/agent-extension.ts";
import { BUILTIN_WORKFLOWS } from "../workflows/index.ts";

const builtinNames = new Set<string>(BUILTIN_WORKFLOWS.map((workflow) => workflow.name));
export function isBuiltinWorkflow(name: string): boolean {
	return builtinNames.has(name);
}

export function customWorkflowName(name: string, concurrencyKey?: string): string {
	const workflow = name.trim();
	if (!workflow) throw new Error("Workflow name must be a non-empty string");
	if (isBuiltinWorkflow(workflow))
		throw new Error(`Built-in workflow "${workflow}" is managed by Conversation methods`);
	if (concurrencyKey?.startsWith("conversation:"))
		throw new Error(`Workflow concurrencyKey "${concurrencyKey}" uses a reserved conversation prefix`);
	return workflow;
}

export function prepareWorkflowRegistration(
	registrations: readonly Pick<Extension, "workflows" | "activities">[],
	activities: ActivityMap,
	supervisedChildren: boolean,
) {
	const definitions = new Map<string, Map<number, WorkflowDefinition>>();
	const workflows: WorkflowDefinition[] = [...BUILTIN_WORKFLOWS];
	const mergedActivities: ActivityMap = { ...activities };
	Object.setPrototypeOf(mergedActivities, null);
	for (const registration of registrations) {
		for (const wf of registration.workflows ?? []) {
			const name = wf.name.trim();
			if (!name) throw new Error("Workflow name must be a non-empty string");
			if (isBuiltinWorkflow(name)) {
				throw new Error(`Custom workflow cannot reuse built-in workflow name: ${name}`);
			}
			const version = wf.version ?? 1;
			if (definitions.get(name)?.has(version)) {
				throw new Error(`Duplicate workflow name: ${name} (version ${version})`);
			}
			if (wf.supervision === "drain" && !supervisedChildren) {
				throw new Error(`Workflow "${name}" requires an engine with supervised children`);
			}
			const normalized = name === wf.name ? wf : { ...wf, name };
			registerWorkflowDefinitions(definitions, [normalized]);
			// Typed starts check the original instance even when the engine uses a trimmed name.
			if (normalized !== wf) definitions.get(name)?.set(version, wf);
			workflows.push(normalized);
		}
		for (const [rawName, handler] of Object.entries(registration.activities ?? {})) {
			const name = rawName.trim();
			if (!name || name === "__proto__" || name === "constructor" || name === "prototype") {
				throw new Error(`Invalid custom activity name: ${rawName}`);
			}
			if (typeof handler !== "function") throw new TypeError(`Custom activity "${name}" must be a function`);
			if (Object.hasOwn(activities, name)) {
				throw new Error(`Custom activity cannot override built-in activity: ${name}`);
			}
			if (Object.hasOwn(mergedActivities, name)) throw new Error(`Duplicate activity name: ${name}`);
			mergedActivities[name] = handler;
		}
	}
	return { definitions, workflows, activities: mergedActivities };
}
