import { npmRegistry, registryUrl } from "../http/registry-url.ts";
import type { Static } from "typebox";
import {
	exactVersion,
	minimumVersion,
	type PackageRequirements,
	type PluginPackageSource,
	type PluginPackageReview,
} from "./package-types.ts";
import { sha256Hex } from "./revision-store.ts";

export function packageId(source: PluginPackageSource) {
	const id = source.kind === "npm" ? [source.kind, source.registry, source.name] : [source.kind, source.repository];
	if (source.plugin) id.push(source.plugin);
	return sha256Hex(JSON.stringify(id));
}

function dependencySource(
	parent: PluginPackageSource,
	source: Static<typeof PackageRequirements>[number]["source"],
): PluginPackageSource {
	if (source.kind === "sibling") return { ...parent, plugin: source.plugin };
	if (source.kind === "npm") {
		const registry = npmRegistry(parent.kind === "npm" ? parent.registry : undefined);
		if (source.registry !== undefined && npmRegistry(source.registry) !== registry)
			throw new Error("Use the selected registry for required plugins.");
		return { ...source, registry };
	}
	if (!source.repository.startsWith("https://") || registryUrl(source.repository).origin !== "https://github.com")
		throw new Error("Required Git plugins must use a pinned HTTPS source on github.com.");
	return source;
}

export function pluginRequirements(parent: PluginPackageSource, entries: Static<typeof PackageRequirements>) {
	const names = new Set<string>();
	return entries.map((entry) => {
		if (names.has(entry.name)) throw new Error("Repeated required plugin name.");
		names.add(entry.name);
		const source = dependencySource(parent, entry.source);
		return { ...entry, id: packageId(source), source };
	});
}

/** A minimum is a stable major.minor.patch release, compared without dropping large digits. */
export function meetsMinimum(version: string, minimum: string) {
	if (!exactVersion.test(version) || !minimumVersion.test(minimum)) return false;
	const release = version.replace(/\+.*/, "");
	const parts = release.replace(/-.*/, "").split(".").map(BigInt);
	for (const [index, value] of minimum.split(".").map(BigInt).entries()) {
		const actual = parts[index];
		if (actual !== value) return actual !== undefined && actual > value;
	}
	return !release.includes("-");
}

export async function resolvePluginGroup(
	root: PluginPackageReview,
	stage: (source: PluginPackageSource) => Promise<PluginPackageReview>,
	installed?: (id: string, name: string) => string | undefined,
) {
	const seen = new Map([[root.id, root]]);
	const names = new Map<string, string>();
	const active = new Set<string>();
	const ordered: PluginPackageReview[] = [];
	async function visit(item: PluginPackageReview) {
		active.add(item.id);
		for (const { name, id, source, minimumVersion } of item.requiredPlugins ?? []) {
			if (active.has(id)) throw new Error("Plugin dependency cycle.");
			if (names.has(name) && names.get(name) !== id) throw new Error(`Conflicting sources for ${name}`);
			names.set(name, id);
			const present = installed?.(id, name);
			if (present !== undefined && (!minimumVersion || meetsMinimum(present, minimumVersion))) continue;
			let found = seen.get(id);
			if (!found) {
				if (seen.size >= 33) throw new Error("A package can bring at most 32 other plugins.");
				found = await stage(source);
				seen.set(id, found);
				await visit(found);
			} else if (
				(source.kind === "git" ? source.commit : source.version) !==
				(found.source.kind === "git" ? found.source.commit : found.source.version)
			) {
				throw new Error(`Conflicting revisions for ${name}`);
			}
			if (minimumVersion && !meetsMinimum(found.version, minimumVersion))
				throw new Error(`${item.name} requires ${name} ${minimumVersion} or later.`);
		}
		active.delete(item.id);
		ordered.push(item);
	}
	await visit(root);
	return ordered;
}
