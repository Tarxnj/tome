import { createHash } from "node:crypto";
import {
	copyFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { mapLinks, markdownFiles } from "./markdown.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const platform = process.platform === "win32" ? "windows" : process.platform;
const label = `${platform}-${process.arch}`;
const destination = path.resolve(
	process.argv[2] ?? path.join(root, "release", `tome-toolkit-${manifest.version}-${label}`),
);
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run this script with npm run pack.");
if (existsSync(destination) && readdirSync(destination).length)
	throw new Error(`Output directory is not empty: ${destination}`);
if (!existsSync(path.join(root, "LICENSE"))) throw new Error("The release license is missing.");
mkdirSync(path.join(destination, "packages"), { recursive: true });
const dependencies = {};
const staging = mkdtempSync(path.join(tmpdir(), "tome-pack-"));
const packageDirectories = manifest.workspaces
	.filter((entry) => entry.startsWith("packages/"))
	.map((workspace) => {
		const directory = path.join(root, workspace);
		return { directory, name: JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")).name };
	});

const guides = path.join(root, "docs");
function filesIn(directory) {
	return readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(entry.parentPath, entry.name));
}
const guideFiles = filesIn(guides);
const inventory = JSON.parse(readFileSync(path.join(guides, "api/coverage.json"), "utf8"));
const reexportsDependencies = new Set(
	inventory.bindings
		.filter((binding) => binding.reference.startsWith("declarations/dependencies/"))
		.map((binding) => binding.entrypoint.split("/").slice(0, 2).join("/")),
);

function stageGuides(staged, name) {
	const sources = new Map([
		[path.join(staged, "THIRD_PARTY_NOTICES.txt"), path.join(root, "THIRD_PARTY_NOTICES.txt")],
	]);
	const shortName = path.basename(name);
	for (const source of guideFiles) {
		const relative = path.relative(guides, source);
		const [section, group, owner] = relative.split(path.sep);
		const packageApi =
			section === "api" && (group === shortName || (group === "declarations" && owner === shortName));
		const dependencyApi = section === "api" && group === "declarations" && owner === "dependencies";
		if (name !== "@tome/agent" && !packageApi && !(dependencyApi && reexportsDependencies.has(name))) continue;
		const file = path.join(staged, "docs", relative);
		sources.set(file, source);
	}
	if (name === "@tome/agent") {
		for (const file of readdirSync(path.join(root, "examples")))
			if (file.endsWith(".ts") || file === "README.md")
				sources.set(path.join(staged, "docs/examples", file), path.join(root, "examples", file));
	}
	for (const [file, source] of sources) {
		mkdirSync(path.dirname(file), { recursive: true });
		copyFileSync(source, file);
	}
	return sources;
}

function rewriteDocumentation(staged, directory, pkg, guideSources) {
	const installedGuides = new Map([...guideSources].map(([file, source]) => [source, file]));
	for (const filename of markdownFiles(staged)) {
		const source = guideSources.get(filename) ?? path.join(directory, path.relative(staged, filename));
		const rewritten = mapLinks(readFileSync(filename, "utf8"), (link, label, href) => {
			if (/^(?:[a-z]+:|#)/i.test(href)) return link;
			const [pathname, fragment] = href.split("#");
			const target = path.resolve(path.dirname(source), pathname);
			const guide = path.relative(root, target);
			let installed = installedGuides.get(target);
			for (const candidate of packageDirectories) {
				if (installed) break;
				if (candidate.directory !== directory && !pkg.dependencies?.[candidate.name]) continue;
				const relative = target.startsWith(guides + path.sep) ? guide : path.relative(candidate.directory, target);
				if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
				const destination = path.join(staging, path.basename(candidate.directory), relative);
				if (existsSync(destination)) installed = destination;
			}
			if (installed) {
				const relative = path.relative(path.dirname(filename), installed).split(path.sep).join("/");
				return `[${label}](${relative}${fragment === undefined ? "" : `#${fragment}`})`;
			}
			if (!existsSync(target)) throw new Error(`Documentation link target is missing: ${source}: ${href}`);
			const repositoryPath = path.relative(root, target).split(path.sep).join("/");
			return `${label} (\`${repositoryPath}${fragment === undefined ? "" : `#${fragment}`}\` in the source checkout)`;
		});
		writeFileSync(filename, rewritten);
	}
}

try {
	for (const workspace of manifest.workspaces.filter((entry) => entry.startsWith("packages/"))) {
		const directory = path.join(root, workspace);
		const pkg = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
		if (pkg.version !== manifest.version) throw new Error(`Version mismatch: ${pkg.name}`);
		for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
			if (name.startsWith("@tome/") && version !== manifest.version)
				throw new Error(`Dependency version mismatch: ${name}`);
		}
		const staged = path.join(staging, path.basename(workspace));
		mkdirSync(staged);
		for (const file of new Set(["LICENSE", "README.md", ...pkg.files])) {
			const source = path.join(directory, file);
			if (existsSync(source)) cpSync(source, path.join(staged, file), { recursive: true });
		}
		for (const target of Object.values(pkg.exports))
			if (target !== null && typeof target === "object") delete target.source;
		if (Array.isArray(pkg.sideEffects))
			pkg.sideEffects = pkg.sideEffects.filter((file) => !file.startsWith("./src/"));
		const guideSources = stageGuides(staged, pkg.name);
		pkg.files = [...new Set([...pkg.files, "docs", "THIRD_PARTY_NOTICES.txt"])];
		rewriteDocumentation(staged, directory, pkg, guideSources);
		writeFileSync(path.join(staged, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
		const result = spawnSync(
			process.execPath,
			[npm, "pack", staged, "--ignore-scripts", "--json", "--pack-destination", path.join(destination, "packages")],
			{
				cwd: root,
				encoding: "utf8",
			},
		);
		if (result.status !== 0) throw new Error(result.stderr || `Packing ${pkg.name} failed.`);
		const [packed] = Object.values(JSON.parse(result.stdout));
		if (packed?.name !== pkg.name) throw new Error(`Unexpected pack result for ${pkg.name}`);
		if (!packed.files.some((file) => file.path.startsWith("dist/")))
			throw new Error(`Compiled files are missing: ${pkg.name}`);
		if (packed.files.some((file) => /^(?:src|test|node_modules|daemon\/target)\//.test(file.path)))
			throw new Error(`Unexpected source or build files: ${pkg.name}`);
		for (const notice of ["LICENSE", "THIRD_PARTY_NOTICES.txt"]) {
			if (!packed.files.some((file) => file.path === notice))
				throw new Error(`${notice} is missing from ${pkg.name}`);
		}
		if (!packed.files.some((file) => file.path === `docs/api/${path.basename(workspace)}/README.md`))
			throw new Error(`Package API reference is missing: ${pkg.name}`);
		if (pkg.name === "@tome/agent" && !packed.files.some((file) => file.path === "docs/framework.md"))
			throw new Error("The application development guide is missing from the agent package.");
		dependencies[pkg.name] = `file:./packages/${packed.filename}`;
	}
} finally {
	rmSync(staging, { recursive: true, force: true });
}
writeFileSync(
	path.join(destination, "package.json"),
	`${JSON.stringify(
		{
			name: "tome-toolkit",
			version: manifest.version,
			private: true,
			license: manifest.license,
			type: "module",
			engines: manifest.engines,
			devEngines: manifest.devEngines,
			scripts: { examples: manifest.scripts.examples },
			dependencies,
		},
		null,
		2,
	)}\n`,
);
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.txt"])
	copyFileSync(path.join(root, file), path.join(destination, file));
const examples = path.join(destination, "examples");
mkdirSync(examples);
for (const filename of readdirSync(path.join(root, "examples")))
	if (filename.endsWith(".ts")) copyFileSync(path.join(root, "examples", filename), path.join(examples, filename));
mkdirSync(path.join(destination, "scripts"));
copyFileSync(path.join(root, "scripts/run-examples.mjs"), path.join(destination, "scripts/run-examples.mjs"));
writeFileSync(
	path.join(destination, "README.md"),
	[
		"# Install tome",
		"",
		`tome ${manifest.version} requires Node.js ${manifest.engines.node}. Run these commands from the extracted directory.`,
		"",
		"```sh",
		"npm ci --ignore-scripts",
		"npm exec --no -- tome-ai --help",
		"npm run examples",
		"```",
		"",
		"Keep the local packages and lockfile beside the manifest. The first install needs network access or a populated npm cache.",
		"",
		"After installation, open the [guides](./node_modules/@tome/agent/docs/README.md), [specification](./node_modules/@tome/agent/docs/spec.md), or [API reference](./node_modules/@tome/agent/docs/api/README.md).",
		"",
	].join("\n"),
);
writeFileSync(
	path.join(destination, "release.json"),
	`${JSON.stringify(
		{
			version: manifest.version,
		},
		null,
		2,
	)}\n`,
);
const checksums = filesIn(destination).map((file) => {
	const name = path.relative(destination, file).split(path.sep).join("/");
	return `${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${name}`;
});
writeFileSync(path.join(destination, "SHA256SUMS"), `${checksums.sort().join("\n")}\n`);
console.log(destination);
