import { fileURLToPath } from "node:url";
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import type { Loader } from "esbuild";
import type { BuildInputs } from "@tome/spine/host";
import { sha256Hex } from "../security.js";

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

async function compile(path: string) {
	const { build } = await import("esbuild");
	const inputs = new Map<string, { stamp: string; hash: string }>();
	const result = await build({
		absWorkingDir: dirname(path),
		entryPoints: [path],
		bundle: true,
		write: false,
		platform: "node",
		target: "node22",
		format: "esm",
		logLevel: "silent",
		tsconfigRaw: {},
		plugins: [
			{
				name: "extension-inputs",
				setup(builder) {
					builder.onResolve({ filter: /^@tome\/server\/v1$/ }, ({ path }) => ({
						path: fileURLToPath(import.meta.resolve(path)),
					}));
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
	return { source, hash: sha256Hex(source), inputs };
}

type ModuleBuild = Awaited<ReturnType<typeof compile>>;

function unchanged(build: ModuleBuild, verify: boolean) {
	for (const [path, file] of build.inputs) {
		const current = stamp(path);
		if (current === file.stamp && !verify) continue;
		if (sha256Hex(readFileSync(path, "utf8")) !== file.hash) return false;
		file.stamp = current;
	}
	return true;
}

// Compilation never imports the candidate. Only an owner action can activate the reviewed bytes.
export class ModuleSource {
	readonly path: string;
	readonly typescript: boolean;
	#display?: { stamp: string; hash: string };
	#compiled: ModuleBuild | undefined;
	#building: Promise<ModuleBuild> | undefined;
	#saved: { path: string; build: BuildInputs } | undefined;

	constructor(path: string) {
		this.path = path;
		this.typescript = !path.endsWith(".mjs");
	}

	// Recheck the saved input hashes only when the owner first inspects offers after restart.
	restore(path: string, build: BuildInputs) {
		this.#saved = { path, build };
	}

	async #build(verify: boolean) {
		if (this.#saved) {
			const { path, build } = this.#saved;
			this.#saved = undefined;
			try {
				const source = readFileSync(path, "utf8");
				if (sha256Hex(source) === build.hash) {
					const inputs = new Map(build.files.map((file) => [file.path, { stamp: "", hash: file.hash }]));
					this.#compiled = { source, hash: build.hash, inputs };
				}
			} catch {
				// An unavailable cache entry can be built again from the offered source.
			}
		}
		if (this.#compiled && unchanged(this.#compiled, verify)) return this.#compiled;
		this.#building ??= compile(this.path).finally(() => {
			this.#building = undefined;
		});
		const built = await this.#building;
		if (!unchanged(built, verify)) throw new Error("Source changed during the build. Refresh and review it again.");
		this.#compiled = built;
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

	async read() {
		if (this.typescript) {
			const { source, hash, inputs } = await this.#build(true);
			const files = Array.from(inputs, ([path, file]) => ({ path, hash: file.hash }));
			return { source, build: { hash, files } };
		}
		stamp(this.path);
		return { source: readFileSync(this.path, "utf8"), build: undefined };
	}
}
