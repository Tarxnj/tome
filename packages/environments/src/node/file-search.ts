import { opendir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@tome/core/context";
import { isIgnored, loadIgnoreRules, type IgnoreRule } from "./ignore-rules.ts";
import { FileError, type FileSearch, type FileSearchMatch, type FileSearchOptions } from "../execution-env.ts";
import { fileOperation } from "./file-operations.ts";

type SearchDirectory = { path: string; rules: readonly IgnoreRule[] };
type SearchEntry = { path: string; dir: boolean };

function match(entry: SearchEntry, words: string[], prefix: string) {
	if (!entry.path.toLowerCase().startsWith(prefix)) return;
	const path = entry.path.slice(prefix.length).toLowerCase();
	if (!path || (!words.length && path.includes("/"))) return;
	const marks = new Set<number>();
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
			for (let i = 0; i < word.length; i++) marks.add(prefix.length + index + i);
		} else {
			if (literal || end) return;
			let at = -1;
			for (let i = 0; i < word.length; i++) {
				const next = path.indexOf(word.charAt(i), at + 1);
				if (next === -1) return;
				score += next === at + 1 ? 3 : 1;
				marks.add(prefix.length + next);
				at = next;
			}
		}
	}
	const result: FileSearchMatch = marks.size ? { ...entry, marks: [...marks].sort((a, b) => a - b) } : entry;
	return { score, result };
}

export async function openNodeFileSearch(
	root: string,
	options: FileSearchOptions,
	context: Context,
): Promise<FileSearch> {
	const max = options.maxEntries ?? 500_000;
	if (!Number.isSafeInteger(max) || max < 1)
		throw new FileError("invalid", "maxEntries must be a positive integer", root);
	if (!(await stat(root)).isDirectory()) throw new FileError("not_directory", "Expected a directory", root);
	const exclude = new Set([".git", ...(options.exclude ?? [])]);
	const deferred = options.defer ?? [];
	const entries: SearchEntry[] = [];
	const queue: SearchDirectory[] = [{ path: "", rules: [] }];
	const parked = new Map<string, SearchDirectory>();
	let prefix = "",
		cursor = 0,
		closed = false,
		truncated = false;
	let pending: Promise<void> | undefined;
	let failure: Error | undefined;
	function schedule() {
		if (!pending && !closed && !truncated && !failure && cursor < queue.length)
			pending = walk()
				.catch((err: unknown) => {
					failure = err instanceof Error ? err : new Error(String(err));
				})
				.finally(() => {
					pending = undefined;
					schedule();
				});
	}
	async function walk() {
		while (!closed && cursor < queue.length) {
			const directory = queue[cursor++];
			if (!directory) break;
			const base = directory.path ? `${directory.path}/` : "";
			const full = join(root, directory.path);
			try {
				const rules =
					options.gitignore === false
						? directory.rules
						: await loadIgnoreRules(directory.rules, join(full, ".gitignore"), base);
				const stream = await opendir(full);
				for await (const item of stream) {
					if (closed) return;
					if (exclude.has(item.name)) continue;
					const path = base + item.name,
						dir = item.isDirectory();
					if (isIgnored(rules, path, dir)) continue;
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
		cursor = 0;
	}
	const stop = () => {
		closed = true;
		parked.clear();
		entries.length = 0;
		queue.length = cursor = 0;
	};
	context.abortSignal?.addEventListener("abort", stop, { once: true });
	if (context.abortSignal?.aborted) stop();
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
				const results = entries.map((entry) => match(entry, words, prefix)).filter((value) => value !== undefined);
				results.sort(
					(a, b) =>
						b.score - a.score ||
						(!words.length ? Number(b.result.dir) - Number(a.result.dir) : 0) ||
						a.result.path.length - b.result.path.length ||
						a.result.path.localeCompare(b.result.path),
				);
				return {
					matches: results.slice(0, limit).map((hit) => hit.result),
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
