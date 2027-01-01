import { opendir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@tome/kit/context";
import type { FileIgnoreRules } from "../file-ignore.ts";
import { loadIgnoreRules, workTreeRules } from "./ignore-rules.ts";
import { FileError, toError, type FileSearch, type FileSearchMatch, type FileSearchOptions } from "../execution-env.ts";
import { checkFileContext, fileOperation } from "./file-operations.ts";

type SearchDirectory = { path: string; rules: FileIgnoreRules };
type SearchEntry = { path: string; dir: boolean };

function rank(entry: SearchEntry, words: string[], prefix: string, marks?: Set<number>) {
	const folded = entry.path.toLowerCase();
	if (!folded.startsWith(prefix)) return;
	const path = folded.slice(prefix.length);
	if (!path || (!words.length && path.includes("/"))) return;
	let score = 0;
	for (let word of words) {
		const exclude = word.startsWith("!");
		if (exclude) word = word.slice(1);
		const anchored = word.startsWith("^"),
			literal = word.startsWith("'") || anchored;
		if (literal) word = word.slice(1);
		const end = word.endsWith("$");
		if (end) word = word.slice(0, -1);
		if (!word) continue;
		const index = end ? path.lastIndexOf(word) : path.indexOf(word);
		const exact = index >= 0 && (!anchored || index === 0) && (!end || index + word.length === path.length);
		if (exclude) {
			if (exact) return;
			continue;
		}
		if (exact) {
			const basename = path.lastIndexOf("/") + 1;
			score += 100 + (index >= basename ? 60 : 0) + (index === basename ? 30 : 0);
			if (marks) for (let i = 0; i < word.length; i++) marks.add(prefix.length + index + i);
		} else {
			if (literal || end) return;
			let at = 0;
			for (const character of word) {
				const next = path.indexOf(character, at);
				if (next === -1) return;
				score += next === at ? 3 : 1;
				marks?.add(prefix.length + next);
				at = next + character.length;
			}
		}
	}
	return score;
}

function highlight(entry: SearchEntry, words: string[], prefix: string): FileSearchMatch {
	if (!words.length) return entry;
	const hits = new Set<number>();
	rank(entry, words, prefix, hits);
	if (!hits.size) return entry;
	// One original character can occupy several UTF-16 units after case conversion.
	const marks: number[] = [];
	let original = 0,
		folded = 0;
	for (const character of entry.path) {
		const end = folded + character.toLowerCase().length;
		for (; folded < end; folded++) {
			if (hits.has(folded)) {
				marks.push(original);
				break;
			}
		}
		folded = end;
		original += character.length;
	}
	return { ...entry, marks };
}

export async function openNodeFileSearch(
	root: string,
	options: FileSearchOptions,
	context: Context,
	initial: FileIgnoreRules,
): Promise<FileSearch> {
	const max = options.maxEntries ?? 500_000;
	if (!Number.isSafeInteger(max) || max < 1)
		throw new FileError("invalid", "maxEntries must be a positive integer", root);
	if (!(await stat(root)).isDirectory()) throw new FileError("not_directory", "Expected a directory", root);
	const git = options.gitignore === false ? undefined : await workTreeRules(root, initial);
	checkFileContext(context, root);
	const exclude = new Set([".git", ...(options.exclude ?? [])]);
	const deferred = options.defer ?? [];
	const entries: SearchEntry[] = [];
	const rootPrefix = git?.prefix ?? "";
	const queue: SearchDirectory[] = [{ path: "", rules: git?.rules ?? initial }];
	const parked = new Map<string, SearchDirectory>();
	let prefix = "",
		closed = false,
		truncated = false;
	let pending: Promise<void> | undefined;
	let failure: Error | undefined;
	function schedule() {
		if (!pending && !closed && !truncated && !failure && queue.length)
			pending = walk()
				.catch((err: unknown) => {
					failure = toError(err);
				})
				.finally(() => {
					pending = undefined;
					schedule();
				});
	}
	async function walk() {
		for (const directory of queue) {
			const base = directory.path ? `${directory.path}/` : "";
			const full = join(root, directory.path);
			try {
				const rules =
					options.gitignore === false
						? directory.rules
						: await loadIgnoreRules(directory.rules, join(full, ".gitignore"), rootPrefix + base);
				const stream = await opendir(full);
				for await (const item of stream) {
					if (closed) return;
					if (exclude.has(item.name)) continue;
					const path = base + item.name,
						dir = item.isDirectory();
					if (rules.ignores(rootPrefix + path, dir)) continue;
					if (entries.length >= max) {
						truncated = true;
						return;
					}
					entries.push({ path, dir });
					if (dir) {
						const next = { path, rules };
						const defer = deferred.some((value) =>
							value.startsWith("*.") ? item.name.endsWith(value.slice(1)) : item.name === value,
						);
						if (defer && !prefix.startsWith(`${path.toLowerCase()}/`)) parked.set(path, next);
						else queue.push(next);
					}
				}
			} catch (e) {
				if (
					!directory.path ||
					!(e instanceof Error) ||
					!("code" in e) ||
					typeof e.code !== "string" ||
					!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(e.code)
				)
					throw e;
			}
		}
		queue.length = 0;
	}
	const stop = () => {
		closed = true;
		parked.clear();
		entries.length = 0;
		queue.length = 0;
	};
	context.abortSignal?.addEventListener("abort", stop, { once: true });
	schedule();
	return {
		query(text, queryOptions, caller) {
			return fileOperation(root, caller, async () => {
				if (closed) throw new FileError("aborted", "File search is closed", root);
				if (failure) throw failure;
				const limit = queryOptions?.limit ?? 20;
				if (!Number.isSafeInteger(limit) || limit < 1)
					throw new FileError("invalid", "limit must be a positive integer", root);
				const query = text.trim().toLowerCase();
				const slash = query.lastIndexOf("/");
				prefix = query.slice(0, slash + 1);
				for (const [name, directory] of parked) {
					if (prefix.startsWith(`${name.toLowerCase()}/`)) {
						parked.delete(name);
						queue.push(directory);
					}
				}
				schedule();
				const words = query
					.slice(slash + 1)
					.split(/\s+/)
					.filter(Boolean);
				const results: { score: number; entry: SearchEntry }[] = [];
				for (const entry of entries) {
					const score = rank(entry, words, prefix);
					if (score !== undefined) results.push({ score, entry });
				}
				results.sort(
					(a, b) =>
						b.score - a.score ||
						(!words.length ? Number(b.entry.dir) - Number(a.entry.dir) : 0) ||
						a.entry.path.length - b.entry.path.length ||
						a.entry.path.localeCompare(b.entry.path),
				);
				return {
					matches: results.slice(0, limit).map(({ entry }) => highlight(entry, words, prefix)),
					scanned: entries.length,
					complete: !pending || truncated,
					truncated,
				};
			});
		},
		async close() {
			context.abortSignal?.removeEventListener("abort", stop);
			stop();
			await pending;
		},
	};
}
