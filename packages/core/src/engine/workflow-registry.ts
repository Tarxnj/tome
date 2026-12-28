import { isEngineKey } from "./run-record.ts";
import type { ActivityMap, WorkflowDefinition } from "./durable-engine.ts";

/** Validate the entire batch before replacing any workflow version. Install the
 * returned handlers so a lazy activity is read exactly once, before publication.
 */
export function registerWorkflowDefinitions(
	registry: Map<string, Map<number, WorkflowDefinition>>,
	workflows: readonly WorkflowDefinition[],
	activities?: ActivityMap,
): ActivityMap {
	const handlers = { ...activities };
	for (const [name, handler] of Object.entries(handlers)) {
		if (!isEngineKey(name)) throw new TypeError("Activity names must be non-empty Unicode text without NUL");
		if (typeof handler !== "function") throw new TypeError(`Activity "${name}" must be a function`);
	}
	const pending: [string, number, WorkflowDefinition][] = [];
	for (const wf of workflows) {
		const { name, version = 1, revision, supervision, signals, migrate } = wf;
		if (!isEngineKey(name) || !name.trim()) throw new TypeError("Workflow name must be a non-empty string");
		if (typeof wf.run !== "function") throw new TypeError(`Workflow "${name}" must provide a run function`);
		if (revision !== undefined && !isEngineKey(revision))
			throw new TypeError("Workflow revision must be non-empty Unicode text without NUL");
		if (!Number.isSafeInteger(version) || version < 1)
			throw new RangeError(`Workflow ${name} version must be a positive integer`);
		if (supervision !== undefined && supervision !== "drain" && supervision !== "manual")
			throw new TypeError(`Workflow "${name}" supervision must be "drain" or "manual"`);
		if (migrate !== undefined && typeof migrate !== "function")
			throw new TypeError(`Workflow "${name}" migrate must be a function`);
		if (signals !== undefined) {
			if (!Array.isArray(signals)) throw new TypeError(`Workflow "${name}" signals must be an array`);
			const names = new Set<string>();
			for (const { name: signal, version: signalVersion = 1, parse } of signals) {
				if (!isEngineKey(signal) || !signal.trim()) throw new TypeError("Signal name must be a non-empty string");
				if (!Number.isSafeInteger(signalVersion) || signalVersion < 1)
					throw new RangeError(`Signal "${signal}" version must be a positive integer`);
				if (typeof parse !== "function") throw new TypeError(`Signal "${signal}" must provide a parse function`);
				if (names.has(signal)) throw new Error(`Workflow ${name} v${version} defines duplicate signal "${signal}"`);
				names.add(signal);
			}
		}
		pending.push([name, version, wf]);
	}
	for (const [name, version, wf] of pending) {
		let versions = registry.get(name);
		if (!versions) {
			versions = new Map();
			registry.set(name, versions);
		}
		versions.set(version, wf);
	}
	return handlers;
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
