import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { API, SymbolFlags } from "typescript/sync";
import { SyntaxKind } from "typescript/ast";
import { headingSlug } from "./markdown.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const destination = path.join(root, "docs/api");
const check = process.argv.includes("--check");
if (process.argv.some((argument, index) => index > 1 && !["--check", "--write"].includes(argument))) {
	throw new Error("Usage: node scripts/api-reference.mjs [--write|--check]");
}
const slash = (value) => value.replaceAll("\\", "/");
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const manifest = JSON.parse(read(path.join(root, "package.json")));
const packages = manifest.workspaces
	.filter((entry) => entry.startsWith("packages/"))
	.map((directory) => ({
		directory,
		...JSON.parse(read(path.join(root, directory, "package.json"))),
	}));
const temporary = mkdtempSync(path.join(tmpdir(), "tome-api-"));
const emitted = path.join(temporary, "emitted");
const api = new API({ cwd: root });
const documents = new Map();
const records = new Map();
const pending = [];
const bindingRows = [];
const moduleRows = [];
const sourceIndexes = new Map();
let sourceProject;
let declarationProject;

function files(directory) {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(directory, entry.name);
		return entry.isDirectory() ? files(file) : [file];
	});
}

function declarationTarget(pkg, target, capture = "*") {
	const conditions = typeof target === "string" ? { default: target } : target;
	const value = conditions.source ?? conditions.types ?? conditions.import ?? conditions.default;
	if (typeof value !== "string") throw new Error(`${pkg.name}: export has no declaration target`);
	return path.resolve(
		root,
		pkg.directory,
		value
			.replaceAll("*", capture)
			.replace(/^\.\/dist\//, "./src/")
			.replace(/\.d\.ts$|\.js$/, ".ts"),
	);
}

function selectedExport(pkg, subpath) {
	if (Object.hasOwn(pkg.exports, subpath)) return { target: pkg.exports[subpath], capture: "" };
	for (const pattern of Object.keys(pkg.exports)
		.filter((key) => key.includes("*"))
		.sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length)) {
		const [before, after] = pattern.split("*");
		if (subpath.startsWith(before) && subpath.endsWith(after)) {
			return {
				target: pkg.exports[pattern],
				capture: subpath.slice(before.length, after ? -after.length : undefined),
			};
		}
	}
	throw new Error(`${pkg.name}${subpath.slice(1)} is not exported`);
}

function entrypointFile(pkg, subpath) {
	return `${path.basename(pkg.directory)}/${subpath === "." ? "index" : subpath.slice(2)}.md`;
}

function entrypoints(pkg) {
	const result = new Map();
	const sourceFiles = files(path.join(root, pkg.directory, "src")).filter(
		(file) => file.endsWith(".ts") && !file.endsWith(".d.ts"),
	);
	for (const [pattern, target] of Object.entries(pkg.exports)) {
		if (target === null) continue;
		const captures = [];
		if (pattern.includes("*")) {
			const [before, after] = declarationTarget(pkg, target).split("*");
			for (const file of sourceFiles) {
				if (file.startsWith(before) && file.endsWith(after))
					captures.push(slash(file.slice(before.length, after ? -after.length : undefined)));
			}
			if (!captures.length) throw new Error(`${pkg.name}${pattern.slice(1)} matches no source files`);
		} else captures.push("");
		for (const capture of captures) {
			const subpath = pattern.replaceAll("*", capture);
			const selected = selectedExport(pkg, subpath);
			if (selected.target === null) continue;
			const source = declarationTarget(pkg, selected.target, selected.capture);
			if (!existsSync(source)) throw new Error(`${pkg.name}${subpath.slice(1)}: missing ${source}`);
			result.set(subpath, {
				pkg,
				subpath,
				specifier: pkg.name + (subpath === "." ? "" : subpath.slice(1)),
				source,
				target: selected.target,
				doc: entrypointFile(pkg, subpath),
				metadata: source.endsWith(".json"),
			});
		}
	}
	return [...result.values()].sort((a, b) => compare(a.specifier, b.specifier));
}

const emittedFile = (source) => path.join(emitted, path.relative(root, source).replace(/\.ts$/, ".d.ts"));
const emittedJavaScript = (source) => emittedFile(source).replace(/\.d\.ts$/, ".js");

function canonical(symbol) {
	return symbol.flags & SymbolFlags.Alias ? declarationProject.checker.getAliasedSymbol(symbol) : symbol;
}

function declarationLocation(node) {
	const filename = node.getSourceFile().fileName;
	const relative = path.relative(emitted, filename);
	if (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
		const source = path.join(root, relative.replace(/\.d\.ts$/, ".ts"));
		return { source, relative: slash(path.relative(root, source)), dependency: false };
	}
	const marker = "/node_modules/";
	const normalized = slash(filename);
	if (normalized.includes(marker)) {
		return {
			source: filename,
			relative: normalized.slice(normalized.lastIndexOf(marker) + marker.length),
			dependency: true,
		};
	}
	throw new Error(`Declaration has no source mapping: ${filename}`);
}

function qualifiedName(symbol) {
	const names = [symbol.name];
	for (let parent = symbol.getParent(); parent && !parent.name.startsWith('"'); parent = parent.getParent())
		names.unshift(parent.name);
	return names.join(".");
}

function register(exported, exposedName = exported.name) {
	const symbol = canonical(exported);
	if (declarationProject.checker.isUnknownSymbol(symbol)) throw new Error(`Unresolved public symbol: ${exposedName}`);
	const nodes = symbol.declarations.map((handle) => handle.resolve(declarationProject)).filter(Boolean);
	if (!nodes.length) throw new Error(`Public symbol has no declaration: ${exposedName}`);
	const location = declarationLocation(nodes[0]);
	const namespace = nodes.some((node) => node.kind === SyntaxKind.SourceFile);
	const name = namespace ? exposedName : qualifiedName(symbol);
	const key = `${location.relative}#${namespace ? "namespace" : name}`;
	// A public type can refer to a private schema of the same name. The compiler
	// exposes the type alone at the entrypoint and both declarations locally.
	const previous = records.get(key);
	if (previous) {
		const added = nodes.filter((node) => !previous.nodes.some((seen) => seen.pos === node.pos));
		if (added.length) {
			previous.nodes.push(...added);
			pending.push({ record: previous, nodes: added });
		}
		return previous;
	}
	const relative = location.relative.replace(/\.d\.[cm]?ts$|\.[cm]?ts$/, "");
	const doc = `declarations/${location.dependency ? `dependencies/${relative}` : relative.replace(/^packages\//, "").replace("/src/", "/")}.md`;
	const record = { key, symbol, nodes, name, location, namespace, doc, references: new Set(), members: [] };
	records.set(key, record);
	pending.push({ record, nodes });
	return record;
}

function topLevel(node) {
	if (node.parent?.kind === SyntaxKind.SourceFile) return true;
	return node.kind === SyntaxKind.VariableDeclaration && node.parent?.parent?.parent?.kind === SyntaxKind.SourceFile;
}

function publicMember(node) {
	return (
		node.name?.kind !== SyntaxKind.PrivateIdentifier &&
		!node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.PrivateKeyword)
	);
}

function declarationText(node) {
	let text = node.getText();
	if (node.kind === SyntaxKind.VariableDeclaration) {
		const statement = node.parent.parent;
		const keyword = statement.getText().match(/\b(const|let|var)\b/)?.[1] ?? "const";
		text = `declare ${keyword} ${text};`;
	} else if (node.kind === SyntaxKind.ClassDeclaration) {
		const start = node.getStart();
		for (const member of [...node.members].filter((member) => !publicMember(member)).sort((a, b) => b.pos - a.pos)) {
			text = text.slice(0, member.pos - start) + text.slice(member.end - start);
		}
	}
	return text
		.replaceAll("\r\n", "\n")
		.replace(/^(?: {4})+/gm, (indent) => "\t".repeat(indent.length / 4))
		.replace(/\n[\t ]*\n[\t ]*\n/g, "\n\n")
		.trim();
}

function nodeName(node) {
	return node.name?.getText() ?? (node.kind === SyntaxKind.Constructor ? "constructor" : undefined);
}

function memberKey(node) {
	return nodeName(node) ?? node.kind;
}

function sourceIndex(file) {
	if (sourceIndexes.has(file)) return sourceIndexes.get(file);
	const source = sourceProject.program.getSourceFile(file);
	if (!source) throw new Error(`Source file is not in TypeScript program: ${file}`);
	const index = new Map();
	function visit(node) {
		const name = nodeName(node);
		if (name && (topLevel(node) || node.parent?.kind === SyntaxKind.ModuleBlock)) {
			const values = index.get(name) ?? [];
			values.push(node);
			index.set(name, values);
		}
		node.forEachChild(visit);
	}
	visit(source);
	sourceIndexes.set(file, index);
	return index;
}

function sourceLine(record, member) {
	if (record.location.dependency) return undefined;
	const name = record.symbol.name;
	const declarations = sourceIndex(record.location.source).get(name);
	let node = declarations?.find((candidate) => candidate.kind === record.nodes[0].kind) ?? declarations?.[0];
	if (!node) throw new Error(`Source declaration is absent: ${record.location.relative}:${name}`);
	if (member) {
		const candidates = node.members?.filter((candidate) => memberKey(candidate) === member.key);
		node = candidates?.[member.overload] ?? node;
	}
	return node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

const slug = headingSlug;

function link(from, to, fragment) {
	let relative = slash(path.relative(path.dirname(path.join(destination, from)), path.join(destination, to)));
	if (!relative) relative = path.basename(to);
	return `${relative}${fragment ? `#${fragment}` : ""}`;
}

function repositoryLink(from, target, line) {
	return `${slash(path.relative(path.dirname(path.join(destination, from)), path.join(root, target)))}${line ? `#L${line}` : ""}`;
}

function signatureBlock(text) {
	const block = `\`\`\`ts\n${text}\n\`\`\``;
	return text.split("\n").length > 60 ? `<details>\n<summary>Declaration</summary>\n\n${block}\n\n</details>` : block;
}

function kind(record) {
	if (record.namespace) return "namespace";
	const node = record.nodes[0];
	return (
		{
			[SyntaxKind.ClassDeclaration]: "class",
			[SyntaxKind.InterfaceDeclaration]: "interface",
			[SyntaxKind.TypeAliasDeclaration]: "type",
			[SyntaxKind.FunctionDeclaration]: "function",
			[SyntaxKind.VariableDeclaration]: "value",
			[SyntaxKind.EnumDeclaration]: "enum",
			[SyntaxKind.ModuleDeclaration]: "namespace",
		}[node.kind] ?? SyntaxKind[node.kind]
	);
}

function put(file, content) {
	if (documents.has(file)) throw new Error(`Duplicate API document: ${file}`);
	documents.set(file, `${content.replace(/[\t ]+$/gm, "").trimEnd()}\n`);
}

try {
	const entries = packages.flatMap(entrypoints);
	const emitConfig = path.join(temporary, "emit.json");
	writeFileSync(
		emitConfig,
		JSON.stringify({
			extends: path.join(root, "tsconfig.json"),
			compilerOptions: {
				noEmit: false,
				emitDeclarationOnly: false,
				declaration: true,
				declarationMap: false,
				sourceMap: false,
				inlineSources: false,
				outDir: emitted,
				rootDir: root,
				typeRoots: [path.join(root, "node_modules/@types")],
			},
			include: packages.map((pkg) => slash(path.join(root, pkg.directory, "src/**/*.ts"))),
		}),
	);
	const compiler = fileURLToPath(import.meta.resolve("typescript/package.json"));
	const result = spawnSync(process.execPath, [path.join(path.dirname(compiler), "bin/tsc"), "-p", emitConfig], {
		cwd: root,
		encoding: "utf8",
	});
	if (result.status !== 0) throw new Error(`API declaration emit failed.\n${result.stdout}${result.stderr}`);
	const paths = Object.fromEntries(
		entries.filter((entry) => !entry.metadata).map((entry) => [entry.specifier, [emittedFile(entry.source)]]),
	);
	paths["*"] = [slash(path.join(root, "node_modules/*"))];
	const declarationConfig = path.join(temporary, "declarations.json");
	writeFileSync(
		declarationConfig,
		JSON.stringify({
			compilerOptions: {
				target: "ES2024",
				module: "NodeNext",
				noEmit: true,
				strict: true,
				skipLibCheck: true,
				types: ["node"],
				typeRoots: [path.join(root, "node_modules/@types")],
				paths,
			},
			include: [slash(path.join(emitted, "packages/*/src/**/*.d.ts"))],
		}),
	);
	const snapshot = api.createSnapshot({ openProjects: [path.join(root, "tsconfig.json"), declarationConfig] });
	sourceProject = snapshot.getConfiguredProject(path.join(root, "tsconfig.json"));
	declarationProject = snapshot.getConfiguredProject(declarationConfig);
	if (!sourceProject || !declarationProject) throw new Error("TypeScript did not load the API projects");
	const runtimeFiles = new Map(
		entries.filter((entry) => !entry.metadata).map((entry) => [entry.specifier, emittedJavaScript(entry.source)]),
	);
	const runtime = await esbuild.build({
		absWorkingDir: temporary,
		entryPoints: [...new Set(runtimeFiles.values())],
		outdir: path.join(temporary, "bundles"),
		outbase: emitted,
		bundle: true,
		write: false,
		metafile: true,
		format: "esm",
		platform: "neutral",
		packages: "external",
		external: ["node:*", "cloudflare:*", "*.wasm"],
		logLevel: "silent",
		plugins: [
			{
				name: "api-workspaces",
				setup(build) {
					build.onResolve({ filter: /^@tome\// }, ({ path: specifier }) => {
						const target = runtimeFiles.get(specifier);
						return target ? { path: target } : undefined;
					});
				},
			},
		],
	});
	if (runtime.warnings.length) throw new Error(JSON.stringify(runtime.warnings));
	const runtimeNames = new Map(
		Object.values(runtime.metafile.outputs)
			.filter((output) => output.entryPoint)
			.map((output) => [path.resolve(temporary, output.entryPoint), new Set(output.exports)]),
	);
	for (const entry of entries) {
		entry.bindings = [];
		if (entry.metadata) continue;
		const sf = declarationProject.program.getSourceFile(emittedFile(entry.source));
		if (!sf) throw new Error(`Missing emitted API module: ${entry.specifier}`);
		const exported = declarationProject.checker
			.getExportsOfModule(declarationProject.checker.getSymbolAtLocation(sf))
			.sort((a, b) => compare(a.name, b.name));
		const values = runtimeNames.get(emittedJavaScript(entry.source));
		if (!values) throw new Error(`Runtime export inventory is absent: ${entry.specifier}`);
		for (const symbol of exported) {
			const record = register(symbol);
			const runtime = values.has(symbol.name);
			const type = Boolean(canonical(symbol).flags & SymbolFlags.Type);
			entry.bindings.push({ name: symbol.name, runtime, type, record });
		}
		for (const name of values)
			if (!entry.bindings.some((binding) => binding.name === name))
				throw new Error(`Runtime export lacks a type declaration: ${entry.specifier}:${name}`);
	}
	for (let index = 0; index < pending.length; index++) {
		const { record, nodes } = pending[index];
		if (record.namespace) {
			record.namespaceExports = declarationProject.checker
				.getExportsOfModule(record.symbol)
				.sort((a, b) => compare(a.name, b.name))
				.map((symbol) => ({ name: symbol.name, record: register(symbol) }));
			continue;
		}
		const identifiers = [];
		for (const node of nodes) {
			function visit(child) {
				if (child.kind === SyntaxKind.Identifier) identifiers.push(child);
				child.forEachChild(visit);
			}
			visit(node);
			if (node.kind === SyntaxKind.ClassDeclaration || node.kind === SyntaxKind.InterfaceDeclaration) {
				const counts = new Map();
				for (const member of node.members.filter(publicMember)) {
					const key = memberKey(member);
					const name = typeof key === "string" ? key : member.getText().split("\n")[0];
					const overload = counts.get(key) ?? 0;
					record.members.push({ key, name, kind: SyntaxKind[member.kind], overload });
					counts.set(key, overload + 1);
				}
			}
		}
		for (const symbol of declarationProject.checker.getSymbolAtLocation(identifiers).filter(Boolean)) {
			const resolved = canonical(symbol);
			const nodes = resolved.declarations.map((handle) => handle.resolve(declarationProject)).filter(Boolean);
			if (!nodes.some(topLevel)) continue;
			const location = declarationLocation(nodes[0]);
			if (location.dependency) continue;
			const target = register(resolved);
			if (target !== record) record.references.add(target);
		}
	}
	const grouped = new Map();
	for (const record of records.values()) grouped.set(record.doc, [...(grouped.get(record.doc) ?? []), record]);
	for (const group of grouped.values()) {
		const duplicates = new Map();
		for (const record of group.sort((a, b) => compare(a.name, b.name))) {
			const base = slug(`Symbol ${record.name}`);
			const previous = duplicates.get(base) ?? 0;
			record.anchor = base + (previous ? `-${previous}` : "");
			duplicates.set(base, previous + 1);
		}
	}
	for (const [doc, group] of grouped) {
		const location = group[0].location;
		const origin = location.dependency
			? `Dependency declaration: \`${location.relative}\`. [Dependency license](${link(doc, "declarations/dependencies/typebox/LICENSE")}).`
			: `Source: [\`${location.relative}\`](${repositoryLink(doc, location.relative)}).`;
		const parts = [`# ${location.relative}`, "", `[API index](${link(doc, "README.md")})`, "", origin];
		for (const record of group) {
			parts.push("", `## Symbol \`${record.name}\``, "", `Kind: ${kind(record)}.`);
			if (!location.dependency)
				parts.push("", `[Source declaration](${repositoryLink(doc, location.relative, sourceLine(record))}).`);
			if (record.namespace) {
				parts.push("", "| Export | Declaration |", "| --- | --- |");
				for (const item of record.namespaceExports)
					parts.push(
						`| \`${item.name}\` | [\`${item.record.name}\`](${link(doc, item.record.doc, item.record.anchor)}) |`,
					);
			} else {
				parts.push("", signatureBlock(record.nodes.map(declarationText).join("\n\n")));
				if (record.members.length) {
					parts.push(
						"",
						"### Members",
						"",
						"Private members are omitted. Public and protected declarations retain their TypeScript modifiers.",
						"",
						"| Member | Declaration |",
						"| --- | --- |",
					);
					for (const member of record.members)
						parts.push(
							`| \`${member.name.replaceAll("|", "\\|")}\` | ${location.dependency ? "Included above" : `[Source](${repositoryLink(doc, location.relative, sourceLine(record, member))})`} |`,
						);
				}
				if (record.references.size)
					parts.push(
						"",
						"Referenced declarations: " +
							[...record.references]
								.sort((a, b) => compare(a.name, b.name))
								.map((target) => `[\`${target.name}\`](${link(doc, target.doc, target.anchor)})`)
								.join(", ") +
							".",
					);
			}
		}
		put(doc, parts.join("\n"));
	}
	for (const entry of entries) {
		const parts = [
			`# \`${entry.specifier}\``,
			"",
			`[Package reference](${link(entry.doc, `${path.basename(entry.pkg.directory)}/README.md`)})`,
			"",
			`Source: [\`${slash(path.relative(root, entry.source))}\`](${repositoryLink(entry.doc, slash(path.relative(root, entry.source)))}).`,
			"",
		];
		if (entry.metadata) {
			parts.push(
				"This entrypoint exports the package manifest.",
				"",
				"```json",
				JSON.stringify(
					{
						name: entry.pkg.name,
						version: entry.pkg.version,
						type: entry.pkg.type,
						license: entry.pkg.license,
						engines: entry.pkg.engines,
					},
					null,
					"\t",
				),
				"```",
			);
		} else {
			parts.push(
				`${entry.bindings.length} named export${entry.bindings.length === 1 ? "" : "s"}. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.`,
				"",
				"| Export | Availability | Kind | Declaration |",
				"| --- | --- | --- | --- |",
			);
			for (const binding of entry.bindings) {
				const availability =
					[binding.runtime && "runtime", binding.type && "type"].filter(Boolean).join(", ") || "type";
				const href = link(entry.doc, binding.record.doc, binding.record.anchor);
				parts.push(
					`| [\`${binding.name}\`](${href}) | ${availability} | ${kind(binding.record)} | \`${binding.record.name}\` |`,
				);
				bindingRows.push({
					entrypoint: entry.specifier,
					name: binding.name,
					runtime: binding.runtime,
					type: binding.type || !binding.runtime,
					declaration: binding.record.key,
					reference: `${binding.record.doc}#${binding.record.anchor}`,
				});
			}
		}
		moduleRows.push({
			entrypoint: entry.specifier,
			reference: entry.doc,
			source: slash(path.relative(root, entry.source)),
			metadata: entry.metadata,
			exports: entry.bindings.map((binding) => binding.name),
		});
		put(entry.doc, parts.join("\n"));
	}
	for (const pkg of packages) {
		const folder = path.basename(pkg.directory);
		const doc = `${folder}/README.md`;
		const parts = [
			`# \`${pkg.name}\` API`,
			"",
			`[All packages](${link(doc, "README.md")})`,
			"",
			`Version: \`${pkg.version}\`. [Package manifest](${repositoryLink(doc, `${pkg.directory}/package.json`)}).`,
			"",
			pkg.description ?? "",
			"",
			"## Entrypoints",
			"",
			"| Import | Named exports | Reference |",
			"| --- | --- | --- |",
		];
		for (const entry of entries.filter((entry) => entry.pkg === pkg))
			parts.push(
				`| \`${entry.specifier}\` | ${entry.metadata ? "Package metadata" : entry.bindings.length} | [Reference](${link(doc, entry.doc)}) |`,
			);
		parts.push(
			"",
			"## Export conditions",
			"",
			"The manifest defines the following export rules. Wildcard rules expand to the entrypoints listed above.",
			"",
			"```json",
			JSON.stringify(pkg.exports, null, "\t"),
			"```",
		);
		const blocked = Object.entries(pkg.exports)
			.filter(([, value]) => value === null)
			.map(([subpath]) => `\`${pkg.name}${subpath.slice(1)}\``);
		if (blocked.length) parts.push("", "## Blocked imports", "", `${blocked.join(", ")}.`);
		put(doc, parts.join("\n"));
	}
	const members = [...records.values()].reduce((sum, record) => sum + record.members.length, 0);
	const coverage = {
		schemaVersion: 1,
		packages: packages.length,
		entrypoints: entries.length,
		moduleEntrypoints: entries.filter((entry) => !entry.metadata).length,
		metadataEntrypoints: entries.filter((entry) => entry.metadata).length,
		exportBindings: bindingRows.length,
		runtimeBindings: bindingRows.filter((binding) => binding.runtime).length,
		typeBindings: bindingRows.filter((binding) => binding.type).length,
		declarations: records.size,
		memberSignatures: members,
		entrypointInventory: moduleRows,
		bindings: bindingRows,
		declarationInventory: [...records.values()].map((record) => ({
			key: record.key,
			name: record.name,
			kind: kind(record),
			reference: `${record.doc}#${record.anchor}`,
			members: record.members.map((member) => ({ name: member.name, kind: member.kind })),
			signatureSha256: createHash("sha256")
				.update(
					record.namespace
						? record.namespaceExports.map((item) => item.name).join("\n")
						: record.nodes.map(declarationText).join("\n\n"),
				)
				.digest("hex"),
		})),
	};
	put("coverage.json", JSON.stringify(coverage, null, "\t"));
	documents.set(
		"declarations/dependencies/typebox/LICENSE",
		readFileSync(path.join(root, "node_modules/typebox/license")),
	);
	const overview = [
		"# Public API reference",
		"",
		"This reference follows the package manifests and fresh TypeScript declarations. Every allowed export rule, expanded wildcard entrypoint, named export, and public class member is indexed here. Shared declarations appear once. Entrypoint pages retain aliases.",
		"",
		"Entrypoint tables list importable names. Declaration pages also contain supporting types used by those names.",
		"",
		"| Package | Entrypoints | Reference |",
		"| --- | --- | --- |",
	];
	for (const pkg of packages)
		overview.push(
			`| \`${pkg.name}\` | ${entries.filter((entry) => entry.pkg === pkg).length} | [API](${path.basename(pkg.directory)}/README.md) |`,
		);
	overview.push(
		"",
		"## Coverage",
		"",
		`${entries.length} entrypoints expose ${bindingRows.length} named export bindings. The reference contains ${records.size} declarations and ${members} class and interface member signatures. [Machine-readable inventory](coverage.json).`,
		"",
		"Availability distinguishes JavaScript values from TypeScript types. A class or enum has both forms. Function overloads and inferred return types come from the compiler's declaration output. Class declarations omit private members. TypeBox declarations retain their [dependency license](declarations/dependencies/typebox/LICENSE).",
		"",
		"## Regeneration",
		"",
		"The generator is [scripts/api-reference.mjs](../../scripts/api-reference.mjs).",
		"",
		"```sh",
		"node scripts/api-reference.mjs --write",
		"node scripts/api-reference.mjs --check",
		"```",
		"",
		"`npm run check` runs the drift check. Generation requires the locked development dependencies and a [supported Node.js version](../install.md#nodejs-versions). Temporary compiler output stays outside the source tree.",
	);
	put("README.md", overview.join("\n"));
	const folded = new Map();
	for (const file of documents.keys()) {
		const key = file.toLowerCase();
		if (folded.has(key)) throw new Error(`API paths collide on Windows: ${file} and ${folded.get(key)}`);
		folded.set(key, file);
	}
	const anchors = new Map();
	for (const [file, content] of documents) {
		if (!file.endsWith(".md")) continue;
		const counts = new Map();
		const found = new Set();
		let fenced = false;
		for (const line of content.split("\n")) {
			if (line.startsWith("```")) fenced = !fenced;
			const match = !fenced && /^(?:#{1,6}) (.+)$/.exec(line);
			if (!match) continue;
			const base = slug(match[1]);
			const count = counts.get(base) ?? 0;
			found.add(base + (count ? `-${count}` : ""));
			counts.set(base, count + 1);
		}
		anchors.set(file, found);
	}
	let checkedLinks = 0;
	for (const [file, content] of documents) {
		if (!file.endsWith(".md")) continue;
		let fenced = false;
		for (const line of content.split("\n")) {
			if (line.startsWith("```")) fenced = !fenced;
			if (fenced) continue;
			for (const [, href] of line.matchAll(/\]\(([^)]+)\)/g)) {
				const [pathname, fragment] = href.split("#");
				const absolute = path.resolve(destination, path.dirname(file), pathname || path.basename(file));
				const target = slash(path.relative(destination, absolute));
				if (!documents.has(target) && !existsSync(absolute)) throw new Error(`Broken API link: ${file}: ${href}`);
				if (fragment && documents.has(target) && !anchors.get(target).has(fragment))
					throw new Error(`Broken API anchor: ${file}: ${href}`);
				if (
					fragment?.startsWith("L") &&
					!documents.has(target) &&
					Number(fragment.slice(1)) > read(absolute).split("\n").length
				)
					throw new Error(`Source line is absent: ${file}: ${href}`);
				checkedLinks++;
			}
		}
	}
	const existing = existsSync(destination)
		? files(destination).map((file) => slash(path.relative(destination, file)))
		: [];
	const stale = existing.filter((file) => !documents.has(file));
	const changed = [...documents]
		.filter(
			([file, text]) =>
				!existsSync(path.join(destination, file)) ||
				!readFileSync(path.join(destination, file)).equals(Buffer.isBuffer(text) ? text : Buffer.from(text)),
		)
		.map(([file]) => file);
	if (check && (stale.length || changed.length))
		throw new Error(
			`API reference is stale. Run node scripts/api-reference.mjs --write.\n${[...stale.map((file) => `Remove ${file}`), ...changed.map((file) => `Update ${file}`)].slice(0, 30).join("\n")}`,
		);
	if (!check) {
		for (const file of stale) rmSync(path.join(destination, file));
		for (const [file, text] of documents) {
			mkdirSync(path.dirname(path.join(destination, file)), { recursive: true });
			writeFileSync(path.join(destination, file), text);
		}
	}
	console.log(
		`API reference ${check ? "checked" : "generated"}: ${packages.length} packages, ${entries.length} entrypoints, ${bindingRows.length} export bindings, ${records.size} declarations, ${members} member signatures, ${documents.size} files, ${checkedLinks} links.`,
	);
} finally {
	api.close();
	rmSync(temporary, { recursive: true, force: true });
}
