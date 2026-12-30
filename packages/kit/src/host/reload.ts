import { errorMessage } from "../error-message.ts";
import { validatePlugin, type PluginDefinition } from "./plugins.ts";

type Definition = Pick<PluginDefinition<unknown, never>, "name" | "requires" | "roles" | "apiVersion" | "version">;

/** Application-owned resources that have to switch in the same publication can opt into one batch. */
export interface PluginReloadOptions {
	readonly atomic?: boolean;
}

/** Successful groups stay active. Each failure identifies all affected names in input order. */
export class PluginReloadError extends AggregateError {
	readonly updated: readonly string[];
	readonly failed: readonly { readonly plugins: readonly string[]; readonly cause: unknown }[];
	constructor(updated: readonly string[], failed: PluginReloadError["failed"]) {
		super(
			failed.map((f) => f.cause),
			failed.map((f) => `${f.plugins.join(", ")}: ${errorMessage(f.cause)}`).join("\n"),
		);
		this.name = "PluginReloadError";
		this.updated = updated;
		this.failed = failed;
	}
}

export function reloadGroups<P extends Definition>(
	current: readonly P[],
	next: readonly P[],
	keys: (plugin: P) => readonly string[],
	atomic: boolean,
): readonly (readonly P[])[] {
	const changed = new Set<string>();
	for (const plugin of next) {
		// Names and dependency lists must be unambiguous before grouping. Check versions inside each group.
		validatePlugin({ name: plugin.name, ...(plugin.requires !== undefined && { requires: plugin.requires }) });
		if (changed.has(plugin.name)) throw new Error(`Duplicate replacement: ${plugin.name}`);
		changed.add(plugin.name);
	}
	if (next.length < 2 || atomic) return [next];
	// Include removed dependencies and ownership transfers as well as new ones.
	const edges = new Map<string, Set<string>>();
	const owners = new Map<string, string>();
	const groups = new Map<string, Set<string>>();
	function merge(a: string, b: string) {
		let left = groups.get(a) ?? new Set([a]);
		let right = groups.get(b) ?? new Set([b]);
		if (left === right) return;
		if (left.size < right.size) [left, right] = [right, left];
		groups.set(a, left);
		groups.set(b, left);
		for (const member of right) {
			left.add(member);
			groups.set(member, left);
		}
	}
	for (const plugin of [...current, ...next]) {
		const links = edges.get(plugin.name) ?? new Set<string>();
		edges.set(plugin.name, links);
		for (const dep of plugin.requires ?? []) links.add(dep);
		for (const role of plugin.roles ?? []) {
			for (const parent of role.inherits ?? []) {
				const separator = parent.indexOf(":");
				if (separator > 0) links.add(parent.slice(0, separator));
			}
		}
		if (!changed.has(plugin.name)) continue;
		for (const key of keys(plugin)) {
			const owner = owners.get(key);
			if (owner) merge(plugin.name, owner);
			else owners.set(key, plugin.name);
		}
	}
	// An unchanged intermediary can lead to a changing dependency. Sharing an unchanged base is harmless.
	for (const name of changed) {
		const visited = new Set(edges.get(name));
		for (const dep of visited) {
			if (changed.has(dep)) merge(name, dep);
			else for (const child of edges.get(dep) ?? []) visited.add(child);
		}
	}
	const result = new Map<Set<string> | string, P[]>();
	for (const plugin of next) {
		const key = groups.get(plugin.name) ?? plugin.name;
		const batch = result.get(key) ?? [];
		batch.push(plugin);
		result.set(key, batch);
	}
	return [...result.values()];
}
