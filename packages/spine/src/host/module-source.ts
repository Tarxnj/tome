import { isBuiltin } from "node:module";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { Loader } from "esbuild";
import { sha256Hex, type BuildInputs } from "./revision-store.ts";

export class ModuleSourceChanged extends Error {}

function stamp(path: string) {
	const file = statSync(path, { bigint: true });
	if (!file.isFile()) throw new Error("Expected an extension file.");
	return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(":");
}

const loaders: Record<string, Loader> = {
	".ts": "ts",
	".mts": "ts",
	".cts": "ts",
	".tsx": "tsx",
	".js": "js",
	".cjs": "js",
	".mjs": "js",
	".jsx": "jsx",
	".json": "json",
};

const options = {
	bundle: true,
	platform: "node",
	target: "node22",
	format: "esm",
	tsconfigRaw: {},
} as const;

// esbuild reads these before onLoad. A new package.json can also change a previously exact import.
function recordPackages(path: string, packages: Map<string, string | null>) {
	for (let dir = dirname(path); !packages.has(dir); dir = dirname(dir)) {
		const file = join(dir, "package.json");
		const present = statSync(file, { throwIfNoEntry: false })?.isFile();
		packages.set(dir, present ? sha256Hex(readFileSync(file, "utf8")) : null);
	}
}

function buildContext(configuration: string, packages: Map<string, string | null>) {
	return sha256Hex(JSON.stringify([configuration, [...packages].sort()]));
}

async function compile(
	path: string,
	{ build }: typeof import("esbuild"),
	configuration: string,
	imports: Readonly<Record<string, string>>,
) {
	const inputs = new Map<string, { stamp: string; hash: string }>();
	const packages = new Map<string, string | null>();
	recordPackages(path, packages);
	let directFiles = true;
	const root = dirname(path);
	const result = await build({
		...options,
		absWorkingDir: root,
		metafile: true,
		entryPoints: [path],
		write: false,
		logLevel: "silent",
		plugins: [
			{
				name: "extension-inputs",
				setup(builder) {
					builder.onResolve({ filter: /.*/ }, ({ path, resolveDir }) => {
						if (isAbsolute(path) || /^\.{1,2}[/\\]/.test(path))
							recordPackages(resolve(resolveDir, path), packages);
						else if (!isBuiltin(path)) directFiles = false;
						const target = imports[path];
						if (Object.hasOwn(imports, path) && target !== undefined) {
							directFiles = false;
							return { path: target };
						}
						return undefined;
					});
					builder.onLoad({ filter: /.*/, namespace: "file" }, ({ path }) => {
						const loader = loaders[extname(path)];
						if (!loader) throw new Error(`Unsupported extension import: ${basename(path)}`);
						const before = stamp(path);
						const contents = readFileSync(path, "utf8");
						inputs.set(path, { stamp: before, hash: sha256Hex(contents) });
						return { contents, loader, resolveDir: dirname(path) };
					});
				},
			},
		],
	});
	const output = result.outputFiles[0];
	if (!output || result.outputFiles.length !== 1) throw new Error("Expected one self-contained module.");
	const source = output.text;
	// Only exact paths have a stable target. A new file can change a fallback import without touching the old helper.
	directFiles &&=
		inputs.has(path) &&
		Object.entries(result.metafile.inputs).every(([file, { imports }]) =>
			imports.every(({ external, original, path: target }) =>
				external
					? isBuiltin(target)
					: original !== undefined && resolve(root, dirname(file), original) === resolve(root, target),
			),
		);
	return {
		source,
		hash: sha256Hex(source),
		inputs,
		context: directFiles ? buildContext(configuration, packages) : undefined,
	};
}

type ModuleBuild = Awaited<ReturnType<typeof compile>>;

function unchanged(build: ModuleBuild, verify: boolean, configuration: string) {
	try {
		const packages = new Map<string, string | null>();
		for (const [path, file] of build.inputs) {
			if (build.context) recordPackages(path, packages);
			const current = stamp(path);
			if (current === file.stamp && !verify) continue;
			if (
				(build.context && realpathSync(path) !== path) ||
				sha256Hex(readFileSync(path, "utf8")) !== file.hash ||
				stamp(path) !== current
			)
				return false;
			file.stamp = current;
		}
		return !build.context || build.context === buildContext(configuration, packages);
	} catch {
		return false;
	}
}

// Compilation never imports the candidate. Only an owner action can activate the reviewed bytes.
export class ModuleSource {
	readonly path: string;
	readonly typescript: boolean;
	#display?: { stamp: string; hash: string };
	#compiled: ModuleBuild | undefined;
	#building: Promise<ModuleBuild> | undefined;
	#saved: { path: string; build: BuildInputs } | undefined;

	readonly #imports: Readonly<Record<string, string>>;
	constructor(path: string, options: { imports?: Readonly<Record<string, string>> } = {}) {
		this.#imports = Object.freeze({ ...options.imports });
		this.path = resolve(path);
		this.typescript = !path.endsWith(".mjs");
	}

	// Recheck the saved input hashes only when the owner first inspects offers after restart.
	restore(path: string, build: BuildInputs) {
		this.#saved = build.directFiles ? { path, build } : undefined;
		this.#compiled = undefined;
	}

	async #build(verify: boolean) {
		const compiler = await import("esbuild");
		const configuration = JSON.stringify([
			compiler.version,
			process.version,
			options,
			loaders,
			this.path,
			Object.entries(this.#imports).sort(),
		]);
		if (this.#saved) {
			const { path, build } = this.#saved;
			this.#saved = undefined;
			try {
				const source = readFileSync(path, "utf8");
				if (build.context && sha256Hex(source) === build.hash) {
					const inputs = new Map(build.files.map((file) => [file.path, { stamp: "", hash: file.hash }]));
					this.#compiled = { source, hash: build.hash, inputs, context: build.context };
				}
			} catch {
				// An unavailable cache entry can be built again from the offered source.
			}
		}
		if (this.#compiled && unchanged(this.#compiled, verify, configuration)) return this.#compiled;
		this.#building ??= compile(this.path, compiler, configuration, this.#imports).finally(() => {
			this.#building = undefined;
		});
		const built = await this.#building;
		if (!unchanged(built, verify, configuration))
			throw new ModuleSourceChanged("Source changed during the build. Refresh and review it again.");
		this.#compiled = built.context ? built : undefined;
		return built;
	}

	async inspect(): Promise<{ sourceRevision?: string; buildError?: string }> {
		try {
			const current = stamp(this.path);
			if (!this.typescript) {
				if (current !== this.#display?.stamp)
					this.#display = { stamp: current, hash: sha256Hex(readFileSync(this.path, "utf8")) };
				return { sourceRevision: this.#display.hash };
			}
		} catch {
			return {};
		}
		try {
			return { sourceRevision: (await this.#build(false)).hash };
		} catch (error) {
			this.#compiled = undefined;
			return { buildError: error instanceof Error ? error.message.slice(0, 500) : "Build failed." };
		}
	}

	/** Verify that the prepared bytes match the revision the caller reviewed. */
	async read(expectedRevision?: string) {
		const candidate = await this.#read();
		if (expectedRevision !== undefined && expectedRevision !== (candidate.build?.hash ?? sha256Hex(candidate.source)))
			throw new ModuleSourceChanged("The offered file changed. Refresh and review it again.");
		return candidate;
	}
	async #read() {
		if (this.typescript) {
			const { source, hash, inputs, context } = await this.#build(true);
			if (!context) return { source, build: undefined };
			const files = Array.from(inputs, ([path, file]) => ({ path, hash: file.hash }));
			return { source, build: { hash, files, context, directFiles: true } };
		}
		stamp(this.path);
		return { source: readFileSync(this.path, "utf8"), build: undefined };
	}
}
