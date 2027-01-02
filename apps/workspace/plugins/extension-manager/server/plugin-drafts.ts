import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isPluginName } from "@tome/kit/plugins";
import type { PluginRequest } from "@tome/shared";
import { isBuiltin } from "node:module";
import { sha256Hex } from "../../../src/security.js";

export function checkDraftName(name: string) {
	if (!isPluginName(name))
		throw new Error("Use up to 64 lowercase letters, digits or hyphens, starting with a letter.");
}

// For interface-only plugins, compile the owner's TSX as its own module instead of nesting JS strings.
export async function compilePlugin(name: string, { workspace, source }: PluginRequest) {
	if (!workspace) {
		if (!source) throw new Error("Supply the plugin source.");
		return buildDraft(source);
	}
	const view = { ...workspace, apiVersion: 1, source: await buildDraft(workspace.source, "tsx") };
	if (view.source.length > 262144) throw new Error("The compiled workspace exceeds 256 KiB.");
	return buildDraft(`export default ${JSON.stringify({ name, workspace: view })};`);
}

// Build a single file in memory. A proposal must never resolve or read arbitrary host files.
export async function buildDraft(source: string, target: "node" | "browser" | "tsx" = "node") {
	const { build } = await import("esbuild");
	const browser = target !== "node";
	const result = await build({
		stdin:
			target === "tsx"
				? { contents: source, loader: "tsx", sourcefile: "workspace.tsx" }
				: browser
					? { contents: source, loader: "js", sourcefile: "workspace.mjs" }
					: { contents: source, loader: "ts", sourcefile: "plugin.ts" },
		write: false,
		bundle: true,
		platform: browser ? "browser" : "node",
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
