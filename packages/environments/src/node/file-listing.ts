import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Context } from "@tome/spine/context";
import { FileError, type FileListing, type ListFilesOptions } from "../execution-env.ts";
import { checkFileContext } from "./file-operations.ts";
import { isIgnored, loadIgnoreRules, type IgnoreRule } from "./ignore-rules.ts";

async function metadata(path: string) {
	try {
		return await lstat(path);
	} catch (error) {
		if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return;
		throw error;
	}
}

async function gitPointer(file: string, prefix: string) {
	const info = await metadata(file);
	if (!info?.isFile() || info.size > 1024 * 1024) return;
	const text = (await readFile(file, "utf8")).trimEnd();
	if (!text.startsWith(prefix) || text.length === prefix.length || text.includes("\0")) return;
	return resolve(dirname(file), text.slice(prefix.length));
}

async function workTree(path: string) {
	for (let root = path; ; root = dirname(root)) {
		const marker = join(root, ".git");
		const info = await metadata(marker);
		if (info) {
			const admin = info.isDirectory() ? marker : await gitPointer(marker, "gitdir: ");
			if (admin && (await metadata(join(admin, "HEAD")))?.isFile()) {
				const common = await gitPointer(join(admin, "commondir"), "");
				return { root, exclude: join(common ?? admin, "info", "exclude") };
			}
		}
		if (root === dirname(root)) return;
	}
}

export async function listNodeFiles(root: string, options: ListFilesOptions, context: Context): Promise<FileListing> {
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
	const git = options.gitignore === false ? undefined : await workTree(root);
	let inherited: readonly IgnoreRule[] = [];
	let prefix = "";
	if (git) {
		inherited = await loadIgnoreRules([], git.exclude, "");
		for (const name of relative(git.root, root).split(sep).filter(Boolean)) {
			inherited = await loadIgnoreRules(inherited, join(git.root, prefix, ".gitignore"), prefix);
			prefix += `${name}/`;
		}
	}

	async function visit(base: string, parents: readonly IgnoreRule[]): Promise<boolean> {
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
			if (!kind || isIgnored(rules, prefix + path, kind === "directory")) continue;
			bytes += Buffer.byteLength(path) + 2;
			if (entries.length >= (options.maxEntries ?? Infinity) || bytes > (options.maxBytes ?? Infinity)) return true;
			entries.push({ path, kind });
			if (kind === "directory" && (await visit(`${path}/`, rules))) return true;
		}
		return false;
	}
	const truncated = await visit("", inherited);
	return { entries, truncated };
}
