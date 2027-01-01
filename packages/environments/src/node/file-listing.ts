import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@tome/kit/context";
import { FileError, type FileListing, type ListFilesOptions } from "../execution-env.ts";
import { checkFileContext } from "./file-operations.ts";
import type { FileIgnoreRules } from "../file-ignore.ts";
import { loadIgnoreRules, workTreeRules } from "./ignore-rules.ts";

export async function listNodeFiles(
	root: string,
	options: ListFilesOptions,
	context: Context,
	initial: FileIgnoreRules,
): Promise<FileListing> {
	for (const value of [options.maxEntries, options.maxBytes, options.timeoutMs]) {
		if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
			throw new FileError("invalid", "Listing limits must be non-negative integers", root);
	}
	const start = performance.now();
	const expired = () => options.timeoutMs !== undefined && performance.now() - start >= options.timeoutMs;
	if (!(await stat(root)).isDirectory()) throw new FileError("not_directory", "Expected a directory", root);
	const excluded = new Set([".git", ...(options.exclude ?? [])]);
	const entries: FileListing["entries"] = [];
	let bytes = 0;
	const git = options.gitignore === false ? undefined : await workTreeRules(root, initial);
	const prefix = git?.prefix ?? "";

	async function visit(base: string, parents: FileIgnoreRules): Promise<boolean> {
		const directory = join(root, base);
		checkFileContext(context, directory);
		if (expired()) return true;
		const rules = git ? await loadIgnoreRules(parents, join(directory, ".gitignore"), prefix + base) : parents;
		const children = await readdir(directory, { withFileTypes: true });
		children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const child of children) {
			checkFileContext(context, directory);
			if (expired()) return true;
			if (excluded.has(child.name) || (options.hidden === false && child.name.startsWith("."))) continue;
			const path = base + child.name;
			const kind = child.isDirectory()
				? "directory"
				: child.isSymbolicLink()
					? "symlink"
					: child.isFile()
						? "file"
						: undefined;
			if (!kind || rules.ignores(prefix + path, kind === "directory")) continue;
			bytes += Buffer.byteLength(path) + 2;
			if (entries.length >= (options.maxEntries ?? Infinity) || bytes > (options.maxBytes ?? Infinity)) return true;
			entries.push({ path, kind });
			if (kind === "directory" && (await visit(`${path}/`, rules))) return true;
		}
		return false;
	}
	const truncated = await visit("", git?.rules ?? initial);
	return { entries, truncated };
}
