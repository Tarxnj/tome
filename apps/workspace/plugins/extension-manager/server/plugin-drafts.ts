import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isPluginName } from "@tome/kit/plugins";
import { isBuiltin } from "node:module";
import { sha256Hex } from "../../../src/security.js";

export function checkDraftName(name: string) {
	if (!isPluginName(name))
		throw new Error("Use up to 64 lowercase letters, digits or hyphens, starting with a letter.");
}

// Build a single file in memory. A proposal must never resolve or read arbitrary host files.
export async function buildDraft(source: string, platform: "node" | "browser" = "node") {
	const { build } = await import("esbuild");
	const browser = platform === "browser";
	const result = await build({
		stdin: browser
			? { contents: source, loader: "js", sourcefile: "workspace.mjs" }
			: { contents: source, loader: "ts", sourcefile: "plugin.ts" },
		write: false,
		bundle: true,
		platform,
		target: browser ? "esnext" : "node22",
		format: "esm",
		logLevel: "silent",
		tsconfigRaw: {},
		metafile: true,
		plugins: [
			{
				name: "single-file",
				setup(builder) {
					builder.onResolve({ filter: /.*/ }, ({ path }) => {
						if (browser) return { errors: [{ text: "Use the workspace API instead of imports." }] };
						return isBuiltin(path)
							? { path, external: true }
							: { errors: [{ text: "Use only built-in Node modules in a plugin draft." }] };
					});
				},
			},
		],
	});
	const output = result.outputFiles[0];
	if (!output || !Object.values(result.metafile.outputs).some(({ exports }) => exports.includes("default")))
		throw new Error(browser ? "Export a default workspace function." : "Export a default plugin object.");
	if (output.contents.length > 512 * 1024) throw new Error("The compiled plugin exceeds the 512 KiB limit.");
	return output.text;
}

// Only authorized changes become local offers. The revision store still decides what actually runs.
export class AuthoredPlugins {
	readonly #dir: string;
	constructor(dataDir: string) {
		this.#dir = join(dataDir, "modules", "authored");
	}

	list() {
		if (!existsSync(this.#dir)) return [];
		if (!lstatSync(this.#dir).isDirectory()) throw new Error("Expected a private plugin folder.");
		return readdirSync(this.#dir, { withFileTypes: true })
			.filter((item) => item.isFile() && item.name.endsWith(".mjs") && isPluginName(basename(item.name, ".mjs")))
			.map((item) => join(this.#dir, item.name));
	}

	path(name: string) {
		checkDraftName(name);
		return join(this.#dir, `${name}.mjs`);
	}

	save(name: string, source: string, revision: string) {
		const path = this.path(name);
		if (sha256Hex(source) !== revision) throw new Error("The compiled plugin revision changed.");
		mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
		if (!lstatSync(this.#dir).isDirectory()) throw new Error("Expected a private plugin folder.");
		const temp = join(this.#dir, `${randomUUID()}.tmp`);
		try {
			writeFileSync(temp, source, { flag: "wx", mode: 0o600, flush: true });
			renameSync(temp, path);
		} finally {
			rmSync(temp, { force: true });
		}
		return path;
	}
}
