import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { socketTempDir } from "./test-temp.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = path.join(root, "work", "browser-acceptance", String(Date.now()));
const site = path.join(output, "site");
mkdirSync(site, { recursive: true });
function run(command, args, cwd, label, env = process.env) {
	const result = spawnSync(command, args, { cwd, env, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
	writeFileSync(path.join(output, `${label}.log`), (result.stdout ?? "") + (result.stderr ?? ""));
	if (result.status !== 0) throw new Error(`${label} failed: ${result.stderr || result.stdout}`);
}
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run with npm run test:browser");
run(process.execPath, [npm, "run", "build"], root, "build");
run(process.execPath, [npm, "run", "test:framework"], root, "browser-bindings", {
	...process.env,
	TOME_TEST_BROWSER: "1",
	TOME_BROWSER_PATH:
		process.env.TOME_BROWSER_PATH ||
		spawnSync("which", ["chromium", "chromium-browser"], { encoding: "utf8" }).stdout?.trim().split("\n")[0] ||
		"",
});
// Compare the installed browser worker with the cases registered by this checkout.
const { registerEngineConformance, registerStoreConformance } = await import("@tome/agent/conformance");
const expectedCases = [];
for (const register of [registerEngineConformance, registerStoreConformance]) {
	const before = expectedCases.length;
	register({ describe: (_, suite) => suite(), it: (name) => expectedCases.push(name) }, "browser");
	if (expectedCases.length === before) throw new Error("Empty browser conformance suite");
}
const installed = path.join(output, "installed");
run(process.execPath, [npm, "run", "pack", "--", installed], root, "pack");
run(process.execPath, [npm, "install", "--ignore-scripts", "--no-audit", "--no-fund"], installed, "install");
const modules = path.join(installed, "node_modules");
const fixture = path.join(root, "packages", "browser", "test", "fixtures");
const unshimmedPublicBuilds = [];
for (const [entry, symbol] of [
	["@tome/browser", "openBrowserRuntime"],
	["@tome/kit", "PluginHost"],
	["@tome/kit/sync", "EventHub"],
	["@tome/kit/http/fetch", "createFetchHandler"],
	["@tome/kit/objects", "ObjectHost"],
	["@tome/kit/jobs", "openJobs"],
	["@tome/agent", "createRuntime"],
	["@tome/engine-sqlite", "SqliteDurableEngine"],
]) {
	await build({
		absWorkingDir: installed,
		stdin: {
			contents: `import { ${symbol} } from ${JSON.stringify(entry)}; globalThis.probe = ${symbol};`,
			resolveDir: installed,
		},
		bundle: true,
		platform: "browser",
		format: "esm",
		target: "chrome120",
		write: false,
		plugins: [
			{
				name: "no-node-shims",
				setup(builder) {
					builder.onResolve({ filter: /^node:/ }, (args) => {
						throw new Error(`Node builtin in public browser entry: ${args.path}`);
					});
				},
			},
		],
	});
	unshimmedPublicBuilds.push(entry);
}
const bundled = await build({
	absWorkingDir: output,
	stdin: { contents: readFileSync(path.join(fixture, "worker.mjs"), "utf8"), resolveDir: installed },
	metafile: true,
	bundle: true,
	platform: "browser",
	format: "esm",
	target: "chrome120",
	nodePaths: [modules],
	outfile: path.join(site, "worker.mjs"),
	plugins: [
		{
			name: "reject-node-builtins",
			setup(builder) {
				builder.onResolve({ filter: /^node:/ }, (args) => {
					if (args.path === "node:assert/strict") return { path: path.join(fixture, "assert.mjs") };
					throw new Error(`Node import reached installed browser build: ${args.path}`);
				});
			},
		},
	],
});
const installedTome = realpathSync(path.join(modules, "@tome"));
const assertionAdapter = realpathSync(path.join(fixture, "assert.mjs"));
const testChai = realpathSync(path.join(root, "node_modules", "chai", "index.js"));
const tomeInputs = [];
for (const input of Object.keys(bundled.metafile.inputs)) {
	if (input === "<stdin>") continue;
	const file = realpathSync(path.resolve(output, input));
	if (file === assertionAdapter || file === testChai) continue;
	if (!file.startsWith(realpathSync(modules) + path.sep))
		throw new Error(`Browser bundle escaped installed consumer: ${file}`);
	if (file.startsWith(installedTome + path.sep)) tomeInputs.push(path.relative(installed, file));
}
if (tomeInputs.length < 10) throw new Error("Installed tome module provenance is incomplete");
writeFileSync(path.join(output, "bundle-metafile.json"), `${JSON.stringify(bundled.metafile, null, 2)}\n`);
const wasm = path.join(modules, "@sqlite.org", "sqlite-wasm", "dist");
copyFileSync(path.join(wasm, "sqlite3.wasm"), path.join(site, "sqlite3.wasm"));
for (const file of ["index.html", "sw.js"]) copyFileSync(path.join(fixture, file), path.join(site, file));
function installedHashes() {
	const hashes = {};
	function visit(directory) {
		for (const item of readdirSync(directory, { withFileTypes: true })) {
			const file = path.join(directory, item.name);
			if (item.isDirectory()) visit(file);
			else if (item.isFile())
				hashes[path.relative(modules, file)] = createHash("sha256").update(readFileSync(file)).digest("hex");
		}
	}
	visit(path.join(modules, "@tome"));
	return hashes;
}
const before = installedHashes();
const gitRoot = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: root, encoding: "utf8" });
const ownsGit = gitRoot.status === 0 && realpathSync(gitRoot.stdout.trim()) === realpathSync(root);
const source = ownsGit ? spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim() : null;
const dirtySource = ownsGit
	? !!spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout.trim()
	: null;
const hashes = {};
for (const entry of readdirSync(path.join(installed, "packages")))
	hashes[entry] = createHash("sha256")
		.update(readFileSync(path.join(installed, "packages", entry)))
		.digest("hex");
writeFileSync(
	path.join(output, "artifact.json"),
	`${JSON.stringify(
		{
			source,
			version: JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version,
			dirtySource,
			installedTomeInputs: tomeInputs,
			expectedCases,
			testOnlyAssertionAdapter: [assertionAdapter, testChai],
			unshimmedPublicBuilds,
			installedPackageHashes: hashes,
		},
		null,
		2,
	)}\n`,
);
run("python3", [path.join(fixture, "verify.py"), output], root, "chromium", {
	...process.env,
	TMPDIR: socketTempDir(),
});
if (JSON.stringify(before) !== JSON.stringify(installedHashes()))
	throw new Error("Acceptance changed installed package bytes");
const result = JSON.parse(readFileSync(path.join(output, "result.json"), "utf8"));
result.installedBytesUnchanged = true;
result.installedFileCount = Object.keys(before).length;
writeFileSync(path.join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
console.log(
	JSON.stringify(
		{
			source: result.source,
			dirtySource: result.dirtySource,
			browser: result.browser,
			installedTomeModules: result.installedTomeInputs.length,
			installedBytesUnchanged: result.installedBytesUnchanged,
			unshimmedPublicBuilds,
			conformancePassed: result.conformance.length,
			indexedDbConformancePassed: result.indexedDb.conformance.length,
			indexedDbRecovery: result.indexedDb.failedWrite,
			agentOutcome: result.agentOutcome,
			adapter: result.adapter,
			cancellationIsolation: result.cancellationIsolation,
			queuedWriterTakeover: result.queuedWriterTakeover.status,
		},
		null,
		2,
	),
);
console.log(`Browser evidence: ${path.join(output, "result.json")}`);
