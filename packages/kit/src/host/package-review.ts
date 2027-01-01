import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { Type } from "typebox";
import { registryUrl } from "../http/registry-url.ts";
import { readSchema } from "../transport/schema.ts";
import {
	PackageRequirements,
	exactVersion,
	type PluginPackageReview,
	type PluginPackageSource,
} from "./package-types.ts";
import { isPluginName } from "./plugins.ts";
import { sha256Hex } from "./revision-store.ts";

const Manifest = Type.Object({
	name: Type.String(),
	version: Type.String(),
	tome: Type.Optional(
		Type.Union([
			Type.Object(
				{ apiVersion: Type.Literal(1), entry: Type.String(), requires: Type.Optional(PackageRequirements) },
				{ additionalProperties: false },
			),
			Type.Object(
				{
					apiVersion: Type.Literal(1),
					plugins: Type.Record(Type.String(), Type.String(), { minProperties: 1, maxProperties: 256 }),
				},
				{ additionalProperties: false },
			),
		]),
	),
	scripts: Type.Optional(Type.Record(Type.String(), Type.String())),
	workspaces: Type.Optional(Type.Unknown()),
});
const LockEntry = Type.Object({
	name: Type.Optional(Type.String()),
	version: Type.Optional(Type.String()),
	resolved: Type.Optional(Type.String()),
	integrity: Type.Optional(Type.String()),
	link: Type.Optional(Type.Boolean()),
	inBundle: Type.Optional(Type.Boolean()),
	optional: Type.Optional(Type.Boolean()),
	dev: Type.Optional(Type.Boolean()),
});
const Lockfile = Type.Object({
	lockfileVersion: Type.Union([Type.Literal(2), Type.Literal(3)]),
	packages: Type.Record(Type.String(), LockEntry),
});

function localPath(root: string, path: string) {
	const target = resolve(root, path);
	const inside = relative(root, target);
	if (!inside || isAbsolute(inside) || inside === ".." || inside.startsWith(`..${sep}`))
		throw new Error("Expected a file inside the plugin package.");
	return target;
}

function readManifest(path: string) {
	const manifest = readSchema(Manifest, JSON.parse(readFileSync(path, "utf8")));
	if (!exactVersion.test(manifest.version) || manifest.workspaces !== undefined)
		throw new Error("A plugin package needs an exact version and cannot contain npm workspaces.");
	return manifest;
}

function selectDirectory(root: string, manifest: ReturnType<typeof readManifest>, plugin?: string) {
	if (!manifest.tome || !("plugins" in manifest.tome)) {
		if (plugin !== undefined) throw new Error("This package does not declare a plugin collection.");
		return root;
	}
	const directories = new Map<string, string>();
	for (const [name, value] of Object.entries(manifest.tome.plugins)) {
		const path = value.replace(/^\.\//, "");
		if (
			!isPluginName(name) ||
			path.split("/").some((part) => !/^[@a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(part) || part === "node_modules")
		)
			throw new Error("Invalid plugin name or package directory.");
		const directory = localPath(root, path);
		if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw new Error("Missing plugin directory.");
		for (const other of directories.values())
			if (other === directory || other.startsWith(directory + sep) || directory.startsWith(other + sep))
				throw new Error("Plugin directories must not overlap.");
		directories.set(name, directory);
	}
	const selected = plugin && directories.get(plugin);
	if (!selected) throw new Error(`Select a plugin from this collection: ${[...directories.keys()].join(", ")}.`);
	return selected;
}

export function packageEntry(root: string, source: PluginPackageSource) {
	const packageRoot = source.kind === "npm" ? join(root, "node_modules", source.name) : root;
	const outer = readManifest(join(packageRoot, "package.json"));
	if (source.kind === "npm" && (outer.name !== source.name || outer.version !== source.version))
		throw new Error("The installed package does not match its requested name and version.");
	const directory = selectDirectory(packageRoot, outer, source.plugin);
	const manifest = directory === packageRoot ? outer : readManifest(join(directory, "package.json"));
	if (!manifest.tome || !("entry" in manifest.tome))
		throw new Error("A plugin package needs tome.apiVersion 1 and a tome.entry path in package.json.");
	const entry = localPath(directory, manifest.tome.entry);
	if (!/\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/.test(entry)) throw new Error("Use a JavaScript or TypeScript plugin entry.");
	return {
		directory,
		entry,
		name: manifest.name,
		requires: manifest.tome.requires,
		version: manifest.version,
		path: source.plugin ? relative(packageRoot, entry).split(sep).join("/") : manifest.tome.entry,
	};
}

export function dependencyLock(source: string, registry = "https://registry.npmjs.org/") {
	const origin = registryUrl(registry).origin;
	const lock = readSchema(Lockfile, JSON.parse(source));
	const dependencies: PluginPackageReview["dependencies"] = [];
	for (const [path, entry] of Object.entries(lock.packages)) {
		if (!path) continue;
		if (
			!/^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/.test(path) ||
			path.split("/").some((part) => part === "." || part === "..") ||
			entry.link
		)
			throw new Error("Package locks cannot use local links, workspaces or paths outside node_modules.");
		if (!entry.version || !exactVersion.test(entry.version))
			throw new Error("Every dependency must have a locked exact version.");
		let integrity = entry.integrity;
		if (entry.inBundle && !integrity) {
			let ancestor = path;
			while (ancestor.includes("/node_modules/")) {
				ancestor = ancestor.slice(0, ancestor.lastIndexOf("/node_modules/"));
				const parent = lock.packages[ancestor];
				if (parent?.integrity) {
					integrity = parent.integrity;
					break;
				}
			}
		}
		if (!integrity || !/^sha(?:256|384|512)-[A-Za-z0-9+/]+={0,2}$/.test(integrity))
			throw new Error("Every dependency needs a SHA-256 or stronger integrity pin in the package lock.");
		if (!entry.inBundle) {
			if (!entry.resolved) throw new Error("Every dependency needs a pinned registry archive.");
			if (registryUrl(entry.resolved).origin !== origin)
				throw new Error("Dependency archives must come from the selected registry.");
		}
		const name = entry.name ?? path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
		dependencies.push({ path, name, version: entry.version, integrity, optional: entry.optional === true });
	}
	if (dependencies.length > 4000) throw new Error("A plugin package exceeds the 4,000 dependency limit.");
	return { lock, dependencies };
}

export function filesRevision(root: string, repository = false) {
	const files: [string, string][] = [];
	let bytes = 0;
	function visit(dir: string) {
		for (const name of readdirSync(dir).sort()) {
			if (repository && name === "node_modules")
				throw new Error("Use the package lock instead of committed node_modules.");
			const path = join(dir, name);
			let info = lstatSync(path);
			if (info.isSymbolicLink()) {
				const target = realpathSync(path);
				localPath(root, relative(root, target));
				info = lstatSync(target);
				if (!info.isFile()) throw new Error("Package links must point to files inside the staged package.");
			} else if (info.isDirectory()) {
				visit(path);
				continue;
			} else if (!info.isFile())
				throw new Error("A plugin package can contain only directories, files and internal file links.");
			bytes += info.size;
			if (bytes > 128 * 1024 * 1024 || files.length >= 20_000)
				throw new Error("A plugin package exceeds 128 MiB or 20,000 files.");
			files.push([
				relative(root, path).split(sep).join("/"),
				createHash("sha256").update(readFileSync(path)).digest("hex"),
			]);
		}
	}
	visit(root);
	return sha256Hex(JSON.stringify(files));
}

export function skippedScripts(root: string, directory: string, lock: ReturnType<typeof dependencyLock>["lock"]) {
	const scripts: PluginPackageReview["skippedScripts"] = [];
	for (const path of new Set(["", ...Object.keys(lock.packages), relative(root, directory).split(sep).join("/")])) {
		const file = join(root, path, "package.json");
		if (!lstatSync(file, { throwIfNoEntry: false })) continue;
		const dependency = readSchema(Manifest, JSON.parse(readFileSync(file, "utf8")));
		if (dependency.scripts && Object.keys(dependency.scripts).length)
			scripts.push({ package: dependency.name, names: Object.keys(dependency.scripts).sort() });
	}
	return scripts;
}
