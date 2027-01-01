import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { verifyMarkdown } from "../markdown.mjs";

const documents = [];
const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const sourceRoot = process.argv[2];
const api = JSON.parse(readFileSync("node_modules/@tome/agent/docs/api/coverage.json", "utf8"));
const runtimeExports = new Map(api.entrypointInventory.map(({ entrypoint }) => [entrypoint, []]));
const publicImports = new Set();
assert.deepEqual(readFileSync("LICENSE"), readFileSync(path.join(sourceRoot, "LICENSE")), "Release license differs");
const cloudflare = new Set(["@tome/codemode/cloudflare", "@tome/images/cloudflare"]);
const nodeBindings = [];
const workerBindings = [];
for (const [index, { entrypoint, name, runtime }] of api.bindings.entries()) {
	if (runtime) runtimeExports.get(entrypoint).push(name);
	const bindings = cloudflare.has(entrypoint) ? workerBindings : nodeBindings;
	bindings.push(`export ${runtime ? "" : "type "}{ ${name} as binding${index} } from ${JSON.stringify(entrypoint)};`);
}
writeFileSync("fixtures/node-bindings.mts", nodeBindings.join("\n"));
writeFileSync("fixtures/worker-bindings.mts", workerBindings.join("\n"));
const counts = {
	node: 0,
	metadata: 0,
	cloudflare: 0,
	blocked: 0,
	licenses: 0,
};

function files(directory, prefix = "./") {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules") return [];
		const relative = prefix + entry.name;
		return entry.isDirectory() ? files(path.join(directory, entry.name), `${relative}/`) : [relative];
	});
}

for (const name of Object.keys(manifest.dependencies)) {
	const directory = path.join("node_modules", name);
	const pkg = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
	assert.equal(pkg.version, manifest.version, `${name}: release version differs`);
	assert.equal(pkg.private, true, `${name}: private distribution flag differs`);
	const license = readFileSync(path.join(sourceRoot, "packages", path.basename(name), "LICENSE"));
	assert.deepEqual(readFileSync(path.join(directory, "LICENSE")), license, `${name}: license differs`);
	counts.licenses++;
	const included = new Set(files(directory));
	for (const [subpath, target] of Object.entries(pkg.exports)) {
		const specifier = name + (subpath === "." ? "" : subpath.slice(1));
		if (target === null) {
			await assert.rejects(import(specifier), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
			counts.blocked++;
			continue;
		}
		const conditions = typeof target === "string" ? { default: target } : target;
		const runtimeTarget = conditions.import ?? conditions.default;
		const captures = [];
		if (subpath.includes("*")) {
			const [prefix, suffix] = runtimeTarget.split("*");
			for (const file of included) {
				if (file.startsWith(prefix) && file.endsWith(suffix))
					captures.push(file.slice(prefix.length, suffix.length ? -suffix.length : undefined));
			}
			assert(captures.length > 0, `${name}${subpath.slice(1)} matches no installed files`);
		} else captures.push("");
		for (const capture of captures) {
			const key = subpath.replaceAll("*", capture);
			if (pkg.exports[key] === null) continue;
			const expanded = name + (key === "." ? "" : key.slice(1));
			for (const [condition, file] of Object.entries(conditions)) {
				const resolved = file.replaceAll("*", capture);
				assert(included.has(resolved), `${expanded}: ${condition} target ${resolved} is absent`);
			}
			if (publicImports.has(expanded)) continue;
			publicImports.add(expanded);
			if (cloudflare.has(expanded)) {
				counts.cloudflare++;
				continue;
			}
			if (key === "./package.json") {
				await import(expanded, { with: { type: "json" } });
				counts.metadata++;
			} else {
				const module = await import(expanded);
				assert.deepEqual(
					Object.keys(module).sort(),
					runtimeExports.get(expanded)?.sort(),
					`${expanded}: documented runtime exports differ`,
				);
				counts.node++;
			}
		}
	}
	for (const file of Object.values(pkg.bin ?? {}))
		assert(existsSync(path.join(directory, file)), `${name}: missing bin`);
	for (const file of included) if (file.endsWith(".md")) documents.push(path.join(directory, file));
}

// Use the guides developers actually receive. Compile each one with its own platform globals.
function extractExample(file, title, name) {
	const readme = readFileSync(file, "utf8");
	const section = readme.split(/^#{2,3} /m).find((part) => part.split(/\r?\n/, 1)[0] === title);
	const source = section?.match(/^```ts\r?\n([\s\S]+?)^```\r?$/m)?.[1];
	assert(source, `${file}: missing TypeScript example under ${title}`);
	writeFileSync(`fixtures/${name}.mts`, source);
}
extractExample(path.join(sourceRoot, "README.md"), "Run an agent without an API key", "quick-start");
extractExample("node_modules/@tome/engine-cloudflare/README.md", "Usage", "workflow-example");

documents.push(path.resolve("README.md"));
Object.assign(counts, verifyMarkdown(documents));
assert.deepEqual(
	[...publicImports].sort(),
	[...runtimeExports.keys()].sort(),
	"Installed imports differ from the API reference",
);
assert.equal(counts.cloudflare, cloudflare.size);
const { defineEngineFactory } = await import("@tome/core/engine");
assert.equal((await import("@tome/agent")).defineEngineFactory, defineEngineFactory);
assert.equal((await import("@tome/agent/engine")).defineEngineFactory, defineEngineFactory);
await import("./image-worker.mjs");
console.log("Installed export verification", JSON.stringify({ conditions: process.execArgv, ...counts }));
