import type { ActivityMap, EngineJsonValue, WorkflowDefinition } from "@tome/core/engine";

/** Bind a named workflow to its input, result and activity types. */
export function defineWorkflow<
	I extends EngineJsonValue = EngineJsonValue,
	R extends EngineJsonValue = EngineJsonValue,
	A extends ActivityMap = ActivityMap,
>(definition: WorkflowDefinition<I, R, A>): WorkflowDefinition<I, R, A> {
	const name = definition.name.trim();
	if (!name) {
		throw new Error("Workflow name must be a non-empty string");
	}
	if (typeof definition.run !== "function") {
		throw new TypeError("Workflow definition must provide a run() function");
	}
	if (definition.version !== undefined && (!Number.isSafeInteger(definition.version) || definition.version < 1)) {
		throw new RangeError(`Workflow version must be a positive integer, got ${definition.version}`);
	}
	return Object.freeze({ ...definition, name });
}
