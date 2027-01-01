import { lstat, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { FileIgnoreRules } from "../file-ignore.ts";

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

export async function workTreeRules(root: string, initial: FileIgnoreRules) {
	const git = await workTree(root);
	if (!git) return;
	let rules = await loadIgnoreRules(initial, git.exclude, "");
	let prefix = "";
	for (const name of relative(git.root, root).split(sep).filter(Boolean)) {
		rules = await loadIgnoreRules(rules, join(git.root, prefix, ".gitignore"), prefix);
		prefix += `${name}/`;
	}
	return { rules, prefix };
}

export async function loadIgnoreRules(rules: FileIgnoreRules, file: string, base: string): Promise<FileIgnoreRules> {
	try {
		if (!(await lstat(file)).isFile()) return rules;
		const content = await readFile(file, "utf8");
		return rules.extend(content, base);
	} catch (error) {
		if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR"))
			return rules;
		throw error;
	}
}
