import type { WorkflowDefinition } from "./durable-engine.ts";

/** Validate the entire batch before replacing any registered workflow version. */
export function registerWorkflowDefinitions(
	registry: Map<string, Map<number, WorkflowDefinition>>,
	workflows: readonly WorkflowDefinition[],
): void {
	for (const wf of workflows) {
		if (typeof wf.name !== "string" || !wf.name.trim())
			throw new TypeError("Workflow name must be a non-empty string");
		if (typeof wf.run !== "function") throw new TypeError(`Workflow "${wf.name}" must provide a run function`);
		const version = wf.version ?? 1;
		if (!Number.isSafeInteger(version) || version < 1)
			throw new RangeError(`Workflow ${wf.name} version must be a positive integer`);
		if (wf.signals) {
			const names = new Set<string>();
			for (const { name } of wf.signals) {
				if (names.has(name)) throw new Error(`Workflow ${wf.name} v${version} defines duplicate signal "${name}"`);
				names.add(name);
			}
		}
	}
	for (const wf of workflows) {
		let versions = registry.get(wf.name);
		if (!versions) {
			versions = new Map();
			registry.set(wf.name, versions);
		}
		versions.set(wf.version ?? 1, wf);
	}
}

/** Use the exact requested definition or, when omitted, the highest registered version. */
export function selectWorkflowVersion(
	versions: ReadonlyMap<number, WorkflowDefinition> | undefined,
	version?: number,
): WorkflowDefinition | undefined {
	if (!versions || versions.size === 0) return undefined;
	if (version !== undefined) return versions.get(version);
	let latest: WorkflowDefinition | undefined;
	let highest = -1;
	for (const [key, def] of versions) {
		if (key > highest) {
			highest = key;
			latest = def;
		}
	}
	return latest;
}
