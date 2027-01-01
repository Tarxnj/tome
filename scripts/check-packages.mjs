import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { API } from "typescript/sync";
import { importedPackage, moduleDependencies, workspaceRuntimeViolation } from "./module-dependencies.ts";
import { levelTwoSection, markdownFiles, verifyMarkdown } from "./markdown.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const app = path.join(root, "apps/workspace");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const allowed = new Map([
	["@tome/telemetry", []],
	["@tome/kit", ["@tome/telemetry"]],
	["@tome/core", ["@tome/kit"]],
	["@tome/ai", ["@tome/telemetry"]],
	["@tome/codemode", []],
	["@tome/environments", ["@tome/kit"]],
	["@tome/tunnel", []],
	["@tome/images", ["@tome/ai"]],
	["@tome/agent", ["@tome/ai", "@tome/core", "@tome/environments", "@tome/telemetry", "@tome/kit"]],
	["@tome/tables", ["@tome/agent", "@tome/core", "@tome/kit"]],
	["@tome/engine-sqlite", ["@tome/core", "@tome/kit"]],
	["@tome/engine-postgres", ["@tome/agent", "@tome/ai", "@tome/core", "@tome/kit"]],
	["@tome/engine-cloudflare", ["@tome/core", "@tome/kit"]],
	["@tome/browser", ["@tome/agent", "@tome/engine-sqlite", "@tome/ai", "@tome/kit"]],
	["@tome/mcp", ["@tome/agent", "@tome/ai", "@tome/kit"]],
	["@tome/tools", ["@tome/agent", "@tome/ai", "@tome/codemode", "@tome/environments", "@tome/images", "@tome/kit"]],
	["@tome/evals", ["@tome/agent", "@tome/ai", "@tome/kit"]],
]);
const packages = new Map();
const workspaces = new Map();
const failures = [];
if (manifest.devEngines.runtime.version !== manifest.engines.node)
	failures.push("The development and runtime Node.js requirements must match.");
for (const directory of manifest.workspaces) {
	const value = JSON.parse(readFileSync(path.join(root, directory, "package.json"), "utf8"));
	const expected = `@tome/${path.basename(directory)}`;
	if (value.name !== expected || workspaces.has(value.name))
		failures.push(`${directory}: expected unique package ${expected}`);
	workspaces.set(value.name, { directory, value });
	if (value.version !== manifest.version) failures.push(`${value.name}: expected version ${manifest.version}`);
	if (value.engines?.node && value.engines.node !== manifest.engines.node)
		failures.push(`${value.name}: expected Node.js ${manifest.engines.node}`);
	if (directory.startsWith("packages/")) packages.set(value.name, { directory, value });
	for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
		for (const [name, version] of Object.entries(value[field] ?? {})) {
			if (name.startsWith("@tome/") && version !== manifest.version)
				failures.push(`${value.name}: expected ${name}@${manifest.version}`);
		}
	}
}
const layout = readFileSync(path.join(root, "docs/layout.md"), "utf8");
for (const heading of ["Packages", "Where a type is defined"]) {
	const section = levelTwoSection(layout, heading);
	const names = new Set();
	for (const [, name] of section.matchAll(/^\|\s*`(@tome\/[^`]+)`\s*\|/gm)) {
		if (names.has(name)) failures.push(`Duplicate package in docs/layout.md under ${heading} — ${name}`);
		names.add(name);
	}
	for (const name of packages.keys()) {
		if (!names.has(name)) failures.push(`Missing package in docs/layout.md under ${heading} — ${name}`);
	}
	for (const name of names) {
		if (!packages.has(name)) failures.push(`Unknown package in docs/layout.md under ${heading} — ${name}`);
	}
}
const historyGuide = ".agents/skills/verify-tome-history/SKILL.md";
const history = readFileSync(path.join(root, historyGuide), "utf8");
const snapshots = new Set();
for (const [, expected, file] of history.matchAll(
	/^([a-f0-9]{64}) {2}(packages\/agent\/(?:src|test)\/(?:[\w-]+\/)*[\w.-]+\.ts)$/gm,
)) {
	if (snapshots.has(file)) failures.push(`${historyGuide}: duplicate snapshot for ${file}`);
	snapshots.add(file);
	const source = path.join(root, file);
	if (!existsSync(source) || createHash("sha256").update(readFileSync(source)).digest("hex") !== expected)
		failures.push(`${file} changed. Repeat the checks in ${historyGuide} before updating its snapshot.`);
}
if (snapshots.size !== 5)
	failures.push(`${historyGuide}: expected the three history and task graph modules and both model tests`);

const desktop = path.join(root, "apps/workspace/desktop/src-tauri");
const native = JSON.parse(readFileSync(path.join(desktop, "tauri.conf.json"), "utf8"));
const crateVersion = readFileSync(path.join(desktop, "Cargo.toml"), "utf8").match(/^version = "([^"]+)"/m)?.[1];
if (native.version !== manifest.version || crateVersion !== manifest.version)
	failures.push(`Desktop version must match ${manifest.version}`);

for (const name of allowed.keys()) if (!packages.has(name)) failures.push(`Missing workspace: ${name}`);
for (const entry of readdirSync(path.join(root, "packages"), { withFileTypes: true }))
	if (entry.isDirectory() && !manifest.workspaces.includes(`packages/${entry.name}`))
		failures.push(`Undeclared package directory: ${entry.name}`);

const projects = new Map([["framework", path.join(root, "tsconfig.json")]]);
for (const [name, { directory }] of workspaces) {
	if (directory.startsWith("apps/") && existsSync(path.join(root, directory, "tsconfig.json")))
		projects.set(name, path.join(root, directory, "tsconfig.json"));
}
const graph = new Map();
function checkImports(label, owner, source) {
	const file = path.resolve(root, label);
	const { value, directory } = workspaces.get(owner);
	const dependencies = moduleDependencies(source);
	graph.set(file, dependencies);
	if (!packages.has(owner)) {
		const relative = path.relative(app, file).split(path.sep).join("/");
		for (const specifier of dependencies.runtime) {
			const issue = workspaceRuntimeViolation(relative, specifier);
			if (issue) failures.push(`${label}: ${issue}`);
		}
	}
	for (const specifier of dependencies.all) {
		if (specifier.startsWith(".")) {
			const target = path.resolve(path.dirname(file), specifier);
			if (packages.has(owner) && !target.startsWith(path.join(root, directory, "src") + path.sep))
				failures.push(`${label}: use the public package import for ${specifier}`);
			if (!packages.has(owner) && !target.startsWith(app + path.sep))
				failures.push(`${label}: import framework code through a public entry point`);
			continue;
		}
		const dependency = importedPackage(specifier);
		if (!dependency || dependency === owner) continue;
		if (dependency.startsWith("@tome/") && !workspaces.has(dependency))
			failures.push(`${label}: unknown workspace ${dependency}`);
		else if (
			!(label === "apps/workspace/web/vite.config.ts" && value.devDependencies?.[dependency]) &&
			![value.dependencies, value.peerDependencies, value.optionalDependencies].some(
				(field) => field && Object.hasOwn(field, dependency),
			)
		)
			failures.push(`${label}: undeclared source dependency ${dependency}`);
	}
}

const api = new API({ cwd: root });
try {
	const snapshot = api.createSnapshot({ openProjects: [...projects.values()] });
	for (const [name, config] of projects) {
		const { program } = snapshot.getConfiguredProject(config);
		for (const file of program.getSourceFileNames()) {
			const label = path.relative(root, file).split(path.sep).join("/");
			if (name === "framework" ? !/^packages\/[^/]+\/src\//.test(label) : !label.startsWith("apps/workspace/"))
				continue;
			if (label.includes("/dist/") || label.includes("/node_modules/")) continue;
			const owner = name === "framework" ? `@tome/${label.split("/")[1]}` : name;
			checkImports(label, owner, program.getSourceFile(file));
		}
	}
} finally {
	api.close();
}

for (const [name, { directory, value }] of packages) {
	const dependencies = allowed.get(name);
	if (!dependencies) {
		failures.push(`Unknown workspace: ${name}`);
		continue;
	}
	for (const field of ["dependencies", "peerDependencies", "optionalDependencies"])
		for (const dependency of Object.keys(value[field] ?? {})) {
			if (!dependency.startsWith("@tome/")) continue;
			if (
				name === "@tome/kit" &&
				dependency === "@tome/codemode" &&
				field === "peerDependencies" &&
				value.peerDependenciesMeta?.[dependency]?.optional === true
			)
				continue;
			if (!dependencies.includes(dependency)) failures.push(`${name}: forbidden ${field} entry ${dependency}`);
		}
	checkSourceFiles(path.join(root, directory, "src"), name);
}
for (const folder of ["src", "web/src", "tokens/src", "plugins"]) checkSourceFiles(path.join(app, folder), folder);

function checkSourceFiles(directory, name) {
	if (!existsSync(directory)) {
		failures.push(`${name}: missing source directory`);
		return;
	}
	for (const file of readdirSync(directory, { recursive: true })) {
		if (name === "plugins" && file.split(path.sep)[1] === "test") continue;
		if (/\.[cm]?[jt]sx?$/.test(file) && !graph.has(path.join(directory, file)))
			failures.push(`${name}: source outside the TypeScript project: ${file}`);
	}
}
const agentPackage = packages.get("@tome/agent");
const workflowModules = new Set();
function checkWorkflowModule(file, sourceDir) {
	if (workflowModules.has(file)) return;
	workflowModules.add(file);
	const dependencies = graph.get(file);
	if (!dependencies) {
		failures.push(`Missing workflow module ${path.relative(root, file)}`);
		return;
	}
	if (dependencies.computed) failures.push(`${path.relative(root, file)}: workflow import must use a literal path`);
	const runtimeSpecifiers = dependencies.runtime;
	for (const specifier of runtimeSpecifiers) {
		if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
			failures.push(`${path.relative(root, file)}: workflow plane must not have runtime import "${specifier}"`);
			continue;
		}
		const resolved = path.resolve(path.dirname(file), specifier);
		if (!resolved.startsWith(sourceDir + path.sep)) {
			failures.push(`${path.relative(root, file)}: workflow plane import escapes agent source: "${specifier}"`);
			continue;
		}
		if (!existsSync(resolved)) {
			failures.push(`${path.relative(root, file)}: workflow plane import is missing: "${specifier}"`);
			continue;
		}
		checkWorkflowModule(resolved, sourceDir);
	}
}
if (agentPackage) {
	const directory = path.join(root, agentPackage.directory);
	checkWorkflowModule(
		path.resolve(directory, agentPackage.value.exports["./workflows"].source),
		path.join(directory, "src"),
	);
}

if (failures.length) throw new Error(failures.join("\n"));
console.log("Package dependency boundaries and workflow purity passed.");

console.log("Verified source documentation", verifyMarkdown(markdownFiles(root)));
