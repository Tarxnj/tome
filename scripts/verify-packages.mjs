import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { releaseChecksums } from "./release-checksums.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const npmExecPath = process.env.npm_execpath;
const tempRoot = mkdtempSync(path.join(tmpdir(), "tome-verify-packages-"));
const releaseDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(tempRoot, "release");
const appDir = path.join(tempRoot, "consumer");

function runChecked(command, args, cwd) {
	const result = spawnSync(command, args, { cwd, stdio: "inherit", encoding: "utf8" });
	if (result.error) throw result.error;
	if (result.status !== 0) {
		throw new Error(`Command failed (${result.status}): ${command} ${args.join(" ")}`);
	}
}

function runNpm(args, cwd) {
	if (npmExecPath) runChecked(process.execPath, [npmExecPath, ...args], cwd);
	else runChecked("npm", args, cwd);
}

// Add only the fixture dependencies so runtime checks still catch missing package dependencies.
function addTypeCheckDependencies(directory, names = []) {
	for (const name of ["@types/node", "undici-types", ...names]) {
		const dest = path.join(directory, "node_modules", name);
		if (!existsSync(dest)) cpSync(path.join(root, "node_modules", name), dest, { recursive: true });
	}
}

function typeCheck(directory, config) {
	runChecked(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "-p", config], directory);
}

try {
	if (!process.argv[2]) {
		if (!npmExecPath) throw new Error("Run this script via npm run verify:packages.");
		runChecked(process.execPath, [npmExecPath, "run", "pack", "--", releaseDir], root);
	}
	if (!existsSync(path.join(releaseDir, "package.json"))) {
		throw new Error(`Release manifest not found at ${releaseDir}`);
	}

	for (const file of [
		"package.json",
		"packages",
		"examples",
		"scripts",
		"LICENSE",
		"README.md",
		"THIRD_PARTY_NOTICES.txt",
		"release.json",
	])
		cpSync(path.join(releaseDir, file), path.join(appDir, file), { recursive: true });
	const lockPath = path.join(releaseDir, "package-lock.json");
	const installFlags = ["--ignore-scripts", "--no-audit", "--no-fund"];
	const consumerLock = path.join(appDir, "package-lock.json");
	const suppliedLock = existsSync(lockPath);
	if (suppliedLock) cpSync(lockPath, consumerLock);
	const checksumPath = path.join(releaseDir, "SHA256SUMS");
	const checksums = releaseChecksums(appDir);
	if (!lstatSync(checksumPath).isFile() || readFileSync(checksumPath, "utf8") !== `${checksums.join("\n")}\n`)
		throw new Error("Release checksum mismatch. Restore the original files or pack a clean bundle.");
	const workspace = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
	const runtime = Object.entries(workspace.packages).filter(
		([location, pkg]) => location.includes("node_modules/") && !pkg.link && !pkg.dev,
	);
	if (!suppliedLock) {
		// Seed npm with reviewed versions. Prune unused packages and optional app peers before a normal npm ci.
		writeFileSync(
			consumerLock,
			JSON.stringify({ lockfileVersion: workspace.lockfileVersion, packages: Object.fromEntries(runtime) }),
		);
		runNpm(["install", "--offline", "--package-lock-only", "--legacy-peer-deps", ...installFlags], appDir);
	}
	const releaseLock = readFileSync(consumerLock);
	const reviewed = new Set();
	for (const [entries, directory] of [
		[runtime, path.join(root, "apps/workspace")],
		[Object.entries(JSON.parse(releaseLock.toString()).packages), appDir],
	]) {
		const notices = readFileSync(path.join(directory, "THIRD_PARTY_NOTICES.txt"), "utf8");
		for (const [location, pkg] of entries) {
			if (!location) continue;
			const name = pkg.name ?? location.split("node_modules/").at(-1);
			if (name.startsWith("@tome/")) continue;
			if (!notices.includes(`\n${name} ${pkg.version}   `)) {
				throw new Error(
					`Missing dependency notice for ${name}@${pkg.version}. Update THIRD_PARTY_NOTICES.txt and repack.`,
				);
			}
			const identity = `${name}@${pkg.version} ${pkg.integrity}`;
			if (directory !== appDir) reviewed.add(identity);
			if (!pkg.integrity || !reviewed.has(identity))
				throw new Error(
					`Unrecognized dependency integrity for ${name}@${pkg.version}. Repack from the workspace lock.`,
				);
		}
	}
	runNpm(["ci", ...installFlags], appDir);
	for (const command of ["tome-store", "tome-ai", "tome-eval", "tome-tunnel"])
		runNpm(["exec", "--no", "--", command, "--help"], appDir);
	runNpm(["run", "examples"], appDir);
	addTypeCheckDependencies(appDir, ["react", "@types/react", "csstype"]);
	cpSync(path.join(root, "scripts/markdown.mjs"), path.join(appDir, "markdown.mjs"));
	cpSync(path.join(root, "scripts/fixtures"), path.join(appDir, "fixtures"), { recursive: true });
	writeFileSync(
		path.join(appDir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				strict: true,
				exactOptionalPropertyTypes: true,
				noUncheckedIndexedAccess: true,
				noImplicitOverride: true,
				noImplicitReturns: true,
				noFallthroughCasesInSwitch: true,
				verbatimModuleSyntax: true,
				skipLibCheck: false,
				noEmit: true,
				module: "NodeNext",
				target: "ES2024",
				types: ["node"],
			},
			files: [
				"fixtures/consumer.ts",
				"fixtures/quick-start.mts",
				"fixtures/ai-subpath-consumer.ts",
				"fixtures/input-reader.mts",
				"fixtures/node-bindings.mts",
				"fixtures/react-bindings.mts",
				...readdirSync(path.join(appDir, "examples"))
					.filter((file) => file.endsWith(".ts"))
					.map((file) => `examples/${file}`),
			],
		}),
	);
	runChecked(process.execPath, ["fixtures/installed-exports.mjs", root], appDir);
	const aliasCheck = ["fixtures/ai-subpath-aliases.mjs", "node_modules/@tome/agent/docs/api/coverage.json"];
	runChecked(process.execPath, ["--conditions=source", "fixtures/installed-exports.mjs", root], appDir);
	runChecked(process.execPath, aliasCheck, appDir);
	runChecked(process.execPath, ["fixtures/crash-recovery.mjs"], appDir);
	runChecked(process.execPath, ["--disallow-code-generation-from-strings", "fixtures/input-reader.mts"], appDir);
	runChecked(process.execPath, ["fixtures/quick-start.mts"], appDir);
	runChecked(process.execPath, ["fixtures/react-bindings.mts"], appDir);
	runChecked(process.execPath, ["fixtures/terminal-extension.mjs"], appDir);
	runChecked(process.execPath, ["examples/mcp-sign-in.ts"], appDir);
	runChecked(process.execPath, ["examples/agent-evaluation.ts"], appDir);
	runChecked(process.execPath, ["--conditions=source", ...aliasCheck], appDir);
	typeCheck(appDir, "tsconfig.json");
	console.log("Verified strict packed TypeScript consumer with skipLibCheck: false.");
	writeFileSync(
		path.join(appDir, "tsconfig.portable.json"),
		JSON.stringify({
			extends: "./tsconfig.json",
			compilerOptions: { lib: ["ES2024", "WebWorker"], types: [] },
			files: ["fixtures/portable-types.mts"],
		}),
	);
	typeCheck(appDir, "tsconfig.portable.json");
	console.log("Verified the packed environment contract and client types without Node globals.");
	writeFileSync(
		path.join(appDir, "tsconfig.workers.json"),
		JSON.stringify({
			extends: "./tsconfig.json",
			compilerOptions: { lib: ["ES2024"], types: [] },
			files: [
				"fixtures/workers-consumer.ts",
				"fixtures/workflow-example.mts",
				"fixtures/worker-bindings.mts",
				path.join(root, "node_modules/@cloudflare/workers-types/index.d.ts"),
			],
		}),
	);
	typeCheck(appDir, "tsconfig.workers.json");
	console.log("Verified strict packed image and sandbox declarations with the Cloudflare Workers platform types.");
	const smokeScript = `
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { createRuntime, defineAgent, defineTool, SqliteConversationStore } = await import("@tome/agent");
const { registerEngineConformance, registerStoreConformance } = await import("@tome/agent/conformance");
const { createModels, fauxAssistantMessage, fauxProvider, fauxText, Type } = await import("@tome/ai");
const { BACKGROUND_CONTEXT } = await import("@tome/kit/context");
const { openNodeSqliteDatabase } = await import("@tome/kit/sqlite/node");
const { JournaledStepError, SqliteDurableEngine } = await import("@tome/engine-sqlite");
const { sqliteEngineFactory } = await import("@tome/engine-sqlite/node");
const { NodeExecutionEnv } = await import("@tome/environments");
const { detectSupportedImageMimeType, imageLimits } = await import("@tome/images");
const { CodingTools, createCodemodeExtension, createFitImagesExtension, createToolSearchExtension } = await import("@tome/tools");

assert.equal(typeof registerEngineConformance, "function");
assert.equal(typeof registerStoreConformance, "function");
assert.equal(typeof JournaledStepError, "function");
assert.equal(typeof sqliteEngineFactory.create, "function");
assert.equal(typeof detectSupportedImageMimeType, "function");
assert.equal(typeof imageLimits, "function");
assert.equal(CodingTools.name, "coding-tools");
assert.equal(typeof createCodemodeExtension, "function");
assert.equal(typeof createFitImagesExtension, "function");
assert.equal(typeof createToolSearchExtension, "function");

const scripted = fauxProvider();
scripted.setResponses([fauxAssistantMessage([fauxText("Consumer install verified.")])]);
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const db = await openNodeSqliteDatabase(":memory:");
const store = await SqliteConversationStore.open(db);
const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 15, ownsDb: false });
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "tome-consumer-cwd-"));
const env = new NodeExecutionEnv({ cwd });
const runtime = createRuntime({ models, store, engine, env, ownsStore: false, ownsEngine: true });

try {
	const ping = defineTool({
		name: "ping",
		description: "Ping",
		parameters: Type.Object({}),
		replay: "safe",
		async execute() {
			return { output: [{ type: "text", text: "pong" }] };
		},
	});
	const agent = defineAgent({
		name: "consumer-smoke",
		model: { provider: model.provider, modelId: model.id },
		tools: [ping],
	});
	const result = await runtime.run(agent, "hello");
	assert.equal(result.submission.status, "done");
} finally {
	await runtime.close();
	await env.cleanup(BACKGROUND_CONTEXT);
	await db.close();
	fs.rmSync(cwd, { recursive: true, force: true });
}

console.log("Verified end-to-end runtime execution from packed tarballs.");
`;

	runChecked(process.execPath, ["--input-type=module", "-e", smokeScript], appDir);
	const release = JSON.parse(readFileSync(path.join(appDir, "package.json"), "utf8"));
	function installSubset(folder, names) {
		const directory = path.join(tempRoot, folder);
		mkdirSync(path.join(directory, "packages"), { recursive: true });
		const dependencies = {};
		for (const name of names) {
			const archive = release.dependencies[name];
			const file = archive.slice("file:".length);
			cpSync(path.join(appDir, file), path.join(directory, file));
			dependencies[name] = archive;
		}
		writeFileSync(
			path.join(directory, "package.json"),
			JSON.stringify({ private: true, type: "module", dependencies }),
		);
		writeFileSync(path.join(directory, "package-lock.json"), releaseLock);
		// npm 10 can keep optional peers from the complete bundle's lockfile in a minimal install.
		runNpm(["install", ...installFlags, "--offline", "--omit=peer"], directory);
		return directory;
	}
	const kitAppDir = installSubset("kit-only", ["@tome/kit", "@tome/telemetry"]);
	const packages = readdirSync(path.join(kitAppDir, "node_modules/@tome"));
	if (packages.sort().join(",") !== "kit,telemetry") throw new Error(`Unexpected kit dependencies: ${packages}`);
	runChecked(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			`
import assert from "node:assert/strict";
import { launchTerminalExtension, renderTerminal } from "@tome/kit/terminal";
assert.equal(renderTerminal({title:"tome",lines:[],status:""}, {rows:6,columns:20})[0], "tome");
await assert.rejects(launchTerminalExtension({
  source: 'return {title:"tome",lines:[],status:""}',
  read: async () => assert.fail("Read a view without a renderer"),
  submit: async () => {},
}, {mode:"plain"}), { message: /Install @tome\\/codemode/ });
`,
		],
		kitAppDir,
	);
	for (const example of [
		"plugin-application.ts",
		"live-application.ts",
		"shared-state.ts",
		"documents.ts",
		"incremental-backup.ts",
		"terminal-dashboard.ts",
	]) {
		cpSync(path.join(appDir, "examples", example), path.join(kitAppDir, example));
		runChecked(process.execPath, example === "terminal-dashboard.ts" ? [example, "--smoke"] : [example], kitAppDir);
	}
	buildSync({
		absWorkingDir: kitAppDir,
		stdin: {
			contents:
				'export * from "@tome/kit"; export * from "@tome/kit/web"; export * from "@tome/kit/sync"; export * from "@tome/kit/objects"; export * from "@tome/kit/plugins"; export * from "@tome/kit/jobs"; export * from "@tome/kit/http/fetch"; export * from "@tome/kit/client"; export * from "@tome/kit/protocol"; export * from "@tome/kit/state"; export * from "@tome/kit/calls"; export * from "@tome/kit/resources"; export * from "@tome/kit/live"; export * from "@tome/kit/delta"; export * from "@tome/kit/react"; export * from "@tome/kit/offline"; export * from "@tome/kit/references"; export * from "@tome/kit/messages";',
			resolveDir: kitAppDir,
		},
		bundle: true,
		platform: "browser",
		format: "esm",
		write: false,
	});
	console.log("Verified standalone plugin host, versioned documents, change feed, shared state and browser client.");
	const engineAppDir = installSubset("engine-only", [
		"@tome/engine-sqlite",
		"@tome/core",
		"@tome/kit",
		"@tome/telemetry",
	]);
	cpSync(path.join(appDir, "examples/checkpoint-task.ts"), path.join(engineAppDir, "checkpoint-task.ts"));
	runChecked(process.execPath, ["checkpoint-task.ts"], engineAppDir);
	const engineLock = JSON.parse(readFileSync(path.join(engineAppDir, "package-lock.json"), "utf8"));
	for (const name of Object.keys(engineLock.packages))
		if (/node_modules\/@tome\/(?:agent|ai)(?:\/|$)/.test(name))
			throw new Error(`Standalone SQLite consumer unexpectedly installed ${name}`);
	for (const name of ["@tome/agent", "@tome/ai"])
		if (existsSync(path.join(engineAppDir, "node_modules", name)))
			throw new Error(`Standalone SQLite consumer unexpectedly installed ${name}`);
	console.log("Standalone SQLite runtime tree", JSON.stringify(Object.keys(engineLock.packages).filter(Boolean)));
	const coreDirectory = realpathSync(path.join(engineAppDir, "node_modules/@tome/core"));
	const core = JSON.parse(readFileSync(path.join(coreDirectory, "package.json"), "utf8"));
	const pureModules = new Set();
	for (const [pkg, entries] of [
		["kit", ["./observer", "./json"]],
		["telemetry", ["./observer"]],
	]) {
		const directory = realpathSync(path.join(engineAppDir, "node_modules/@tome", pkg));
		const { exports } = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
		for (const name of entries) pureModules.add(path.join(directory, exports[name].import));
		if (pkg === "kit") pureModules.add(path.join(directory, "dist/json-tree.js"));
	}
	const neutral = buildSync({
		entryPoints: [path.join(coreDirectory, core.exports["./engine"].import)],
		bundle: true,
		platform: "neutral",
		format: "esm",
		write: false,
		metafile: true,
	});
	for (const input of Object.keys(neutral.metafile.inputs))
		if (
			!pureModules.has(path.resolve(input)) &&
			!path.resolve(input).startsWith(path.join(coreDirectory, "dist/engine") + path.sep)
		)
			throw new Error(`Portable engine contract imported host code: ${input}`);
	console.log("Verified neutral bundle of the installed core engine entry point.");
	cpSync(path.join(root, "scripts/fixtures/engine-only.ts"), path.join(engineAppDir, "engine-only.ts"));
	runChecked(process.execPath, ["engine-only.ts"], engineAppDir);
	addTypeCheckDependencies(engineAppDir);
	writeFileSync(
		path.join(engineAppDir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				strict: true,
				exactOptionalPropertyTypes: true,
				noUncheckedIndexedAccess: true,
				noImplicitOverride: true,
				noImplicitReturns: true,
				noFallthroughCasesInSwitch: true,
				skipLibCheck: false,
				noEmit: true,
				module: "NodeNext",
				target: "ES2024",
				types: ["node"],
			},
			files: ["engine-only.ts"],
		}),
	);
	typeCheck(engineAppDir, "tsconfig.json");
	console.log("Verified strict standalone SQLite consumer without agent or AI dependencies.");
	runChecked(process.execPath, [path.join(root, "scripts/test-workers.mjs"), appDir], root);
	if (!readFileSync(consumerLock).equals(releaseLock))
		throw new Error("Package verification changed the consumer lock.");
	if (!suppliedLock) {
		writeFileSync(lockPath, releaseLock, { flag: "wx" });
		checksums.push(`${createHash("sha256").update(releaseLock).digest("hex")}  package-lock.json`);
		writeFileSync(checksumPath, `${checksums.sort().join("\n")}\n`);
	}
	console.log("Verified release lock with tarball-only npm ci; verification tools are not included in the lock.");
} finally {
	rmSync(tempRoot, { recursive: true, force: true });
}
