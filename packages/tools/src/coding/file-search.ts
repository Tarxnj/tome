import { posix, win32 } from "node:path";
import { defineTool } from "@tome/agent";
import { FileIgnoreRules, FileError, type ExecutionEnv, type FileInfo, getOrThrow } from "@tome/environments";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import { Type, type Static } from "typebox";
import { requireEnv } from "./require-environment.ts";
import { createSearchMatcher, SearchPatternTimeout } from "./search-pattern.ts";
import { caseSensitivePaths, checkedPath, type FileToolOptions } from "./tool-paths.ts";

function searchPattern({ pattern, literal, caseSensitive }: GrepToolInput): RegExp {
	const flags = caseSensitive ? "" : "i";
	const text = () => new RegExp(pattern.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&"), flags);
	if (literal || pattern.length > 200 || /\([^)]*[+*?][^)]*\)[+*?{]/.test(pattern.replaceAll("(?:", "(")))
		return text();
	try {
		return new RegExp(pattern, flags);
	} catch {
		return text();
	}
}

const directory = Type.Optional(
	Type.String({ description: "Directory to inspect, relative to the working directory." }),
);
const maximum = (limit: number, unit: string) =>
	Type.Optional(Type.Integer({ minimum: 1, description: `Maximum ${unit} to return. Defaults to ${limit}.` }));
const ls = Type.Object({ path: directory });
const find = Type.Object({
	query: Type.String({ description: "Part of a name or a wildcard such as *.ts or reports/*.csv." }),
	path: directory,
	maxResults: maximum(80, "paths"),
});
const grep = Type.Object({
	pattern: Type.String({ description: "Case-insensitive regular expression or text." }),
	literal: Type.Optional(Type.Boolean({ description: "Match text exactly, including punctuation." })),
	caseSensitive: Type.Optional(Type.Boolean({ description: "Require matching capitalization." })),
	glob: Type.Optional(
		Type.String({
			minLength: 1,
			maxLength: 200,
			description: "Filter paths by a wildcard such as *.ts or scripts/**/*.ts.",
		}),
	),
	contextLines: Type.Optional(
		Type.Integer({ minimum: 0, maximum: 10, description: "Lines to include before and after each match." }),
	),
	path: Type.Optional(Type.String({ description: "File or directory to search." })),
	maxResults: maximum(60, "matching lines"),
});

export type LsToolInput = Static<typeof ls>;
export type FindToolInput = Static<typeof find>;
export type GrepToolInput = Static<typeof grep>;

const entryLimit = 5_000;
const pathFormat = (path: string) => (/^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? win32 : posix);

interface Candidate {
	path: string;
	kind: FileInfo["kind"];
	size?: number;
}

function requireContinuation(error: unknown, ctx: Context) {
	ctx.abortSignal?.throwIfAborted();
	if (error instanceof FileError && error.code === "aborted") throw error;
}

async function* directoryEntries(env: ExecutionEnv, dir: string, ctx: Context) {
	const reader = getOrThrow(await env.openDirReader(dir, ctx));
	try {
		for (;;) {
			const page = getOrThrow(await reader.next(128, ctx));
			yield* page.entries;
			if (page.done) return;
			if (!page.entries.length) throw new Error("Directory listing did not advance.");
		}
	} finally {
		await reader.close(BACKGROUND_CONTEXT);
	}
}

function scopedRules(env: ExecutionEnv, ctx: Context, options: FileToolOptions, root: string, target: string) {
	const paths = pathFormat(target);
	const subpath = paths.relative(root, target);
	const inside = !paths.isAbsolute(subpath) && subpath !== ".." && !subpath.startsWith(`..${paths.sep}`);
	const anchor = inside ? root : target;
	let incomplete = false;
	const relative = (file: string) => paths.relative(anchor, file).split(paths.sep).join("/");
	async function load(rules: FileIgnoreRules, folder: string, name = ".gitignore") {
		const file = paths.join(folder, name);
		try {
			const source = options.resolvePath ? await options.resolvePath(file, env, ctx) : file;
			if (source !== file) {
				incomplete = true;
				return rules;
			}
			const info = getOrThrow(await env.fileInfo(source, ctx));
			if (info.kind !== "file") return rules;
			if (info.size > 1024 * 1024) throw new Error("Ignore file exceeds the 1 MiB search limit.");
			return rules.extend(getOrThrow(await env.readTextFile(source, ctx)), relative(folder));
		} catch (error) {
			if (error instanceof FileError && (error.code === "not_found" || error.code === "not_directory")) return rules;
			requireContinuation(error, ctx);
			incomplete = true;
			return rules;
		}
	}
	async function ancestors() {
		const initial = new FileIgnoreRules({ caseSensitive: await caseSensitivePaths(env, anchor, ctx) });
		let rules = await load(initial, anchor, ".git/info/exclude");
		let current = anchor;
		if (inside && subpath) {
			for (const name of subpath.split(paths.sep)) {
				rules = await load(rules, current);
				current = paths.join(current, name);
			}
		}
		return rules;
	}
	return {
		ancestors,
		load,
		relative,
		get incomplete() {
			return incomplete;
		},
	};
}

async function* candidates(
	env: ExecutionEnv,
	base: FileInfo,
	root: string,
	text: boolean,
	ctx: Context,
	options: FileToolOptions,
) {
	if (base.kind === "file") {
		yield base;
		return;
	}
	if (base.kind !== "directory") throw new Error("Choose a regular file or directory.");
	const exclude = [".git", "node_modules"];
	if (text) exclude.push("dist");
	if (env.listFiles && !options.resolvePath) {
		const { entries, truncated } = getOrThrow(
			await env.listFiles(base.path, { maxEntries: entryLimit, exclude }, ctx),
		);
		const paths = pathFormat(base.path);
		for (const entry of entries) {
			if (entry.kind === "symlink") continue;
			yield { kind: entry.kind, path: paths.join(base.path, entry.path) };
		}
		if (truncated) yield undefined;
		return;
	}
	let visits = 0;
	const policy = scopedRules(env, ctx, options, root, base.path);
	const seen = new Set([base.path]);
	async function* walk(
		path: string,
		depth: number,
		inherited: FileIgnoreRules,
	): AsyncGenerator<Candidate | undefined> {
		if (depth > 8) {
			yield undefined;
			return;
		}
		try {
			const current = depth && options.resolvePath ? await options.resolvePath(path, env, ctx) : path;
			const rules = await policy.load(inherited, current);
			const ignored = (item: FileInfo) =>
				item.kind === "symlink" ||
				exclude.includes(item.name) ||
				rules.ignores(policy.relative(item.path), item.kind === "directory");
			for await (const item of directoryEntries(env, current, ctx)) {
				if (++visits > entryLimit) {
					yield undefined;
					return;
				}
				if (ignored(item)) continue;
				let candidate = item;
				if (options.resolvePath) {
					try {
						const resolved = await options.resolvePath(item.path, env, ctx);
						if (seen.has(resolved)) continue;
						if (resolved !== item.path) {
							if (pathFormat(resolved).dirname(resolved) !== current) {
								yield undefined;
								continue;
							}
							candidate = getOrThrow(await env.fileInfo(resolved, ctx));
							if (ignored(candidate)) continue;
						}
						seen.add(resolved);
					} catch (error) {
						requireContinuation(error, ctx);
						yield undefined;
						continue;
					}
				}
				yield candidate;
				if (candidate.kind === "directory") yield* walk(candidate.path, depth + 1, rules);
				if (visits > entryLimit) return;
			}
		} catch (error) {
			requireContinuation(error, ctx);
			if (!depth) throw error;
			yield undefined;
		}
	}
	yield* walk(base.path, 0, await policy.ancestors());
	if (policy.incomplete) yield undefined;
}

export async function searchFiles(
	env: ExecutionEnv,
	path: string,
	max: number,
	match: string | RegExp,
	ctx: Context,
	options: FileToolOptions = {},
	filter: Pick<GrepToolInput, "contextLines" | "glob"> = {},
) {
	const pattern = typeof match === "string" ? undefined : match;
	const needle = typeof match === "string" ? match.toLowerCase() : "";
	const cap = Math.min(pattern ? 200 : 250, Math.max(1, Math.trunc(max)));
	const target = await checkedPath(env, path, ctx, options);
	const base = getOrThrow(await env.fileInfo(target, ctx));
	const paths = pathFormat(base.path);
	const root = getOrThrow(await env.absolutePath(".", ctx));
	const relativeName = (from: string, path: string) =>
		paths.relative(from, path).split(paths.sep).join("/") || paths.basename(path);
	const found: string[] = [];
	const glob = (pattern ? filter.glob?.toLowerCase() : /[*?]/.test(needle) ? needle : undefined)?.replace(
		/^(?:\.\/)+/,
		"",
	);
	let hits = 0;
	let partial = false;
	let timeout = false;
	let files = 0;
	let matcher: ReturnType<typeof createSearchMatcher> | undefined;
	try {
		scan: for await (const item of candidates(env, base, root, !!pattern, ctx, options)) {
			ctx.abortSignal?.throwIfAborted();
			if (!item) {
				partial = true;
				continue;
			}
			if (pattern && item.kind !== "file") continue;
			if (glob) {
				const key = glob.includes("/") ? relativeName(base.path, item.path) : paths.basename(item.path);
				if (!posix.matchesGlob(key.toLowerCase(), glob)) continue;
			}
			const name = relativeName(root, item.path);
			if (!pattern) {
				if (!glob && !name.toLowerCase().includes(needle)) continue;
				if (found.length >= cap) {
					partial = true;
					break;
				}
				found.push(name);
				continue;
			}
			if (++files > 1_000) {
				partial = true;
				break;
			}
			let text: string;
			try {
				const info = item.size === undefined ? getOrThrow(await env.fileInfo(item.path, ctx)) : item;
				if (info.kind !== "file" || info.size === undefined || info.size > 1024 * 1024)
					throw new Error("The requested file exceeds the 1 MiB search limit.");
				text = getOrThrow(await env.readTextFile(item.path, ctx));
			} catch (error) {
				requireContinuation(error, ctx);
				if (base.kind === "file") throw error;
				partial = true;
				continue;
			}
			matcher ??= createSearchMatcher(pattern, ctx);
			for (const line of await matcher.matchLines(text, cap - hits, filter.contextLines)) {
				if (line.context) {
					found.push(`${name}-${line.line}- ${line.text}`);
					continue;
				}
				if (hits >= cap) {
					partial = true;
					break scan;
				}
				hits++;
				found.push(`${name}:${line.line}: ${line.text}`);
			}
		}
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (!(error instanceof SearchPatternTimeout)) throw error;
		timeout = true;
		partial = true;
	} finally {
		await matcher?.close();
	}
	let text = found.join("\n") || (pattern ? "No matches." : "No files matched.");
	if (partial) text += "\nSearch incomplete. Some paths were unreadable or exceeded the search limits.";
	if (timeout) text += " The pattern exceeded the one second matching limit. Simplify the pattern.";
	return { output: [{ type: "text" as const, text }], details: { count: pattern ? hits : found.length, partial } };
}

export function createGrepTool(options: FileToolOptions = {}) {
	return defineTool({
		name: "grep",
		description: "Search file contents for matching lines. Results include paths and line numbers.",
		parameters: grep,
		async execute(args, api, context) {
			const { output, details } = await searchFiles(
				requireEnv(api),
				args.path || ".",
				args.maxResults ?? 60,
				searchPattern(args),
				context,
				options,
				args,
			);
			return { output, details: { ...details, matchCount: details.count } };
		},
	});
}

export function createFindTool(options: FileToolOptions = {}) {
	return defineTool({
		name: "find",
		description: "Find files by part of the path or a wildcard pattern.",
		parameters: find,
		execute(args, api, context) {
			return searchFiles(requireEnv(api), args.path || ".", args.maxResults ?? 80, args.query, context, options);
		},
	});
}

export function createLsTool(options: FileToolOptions = {}) {
	return defineTool({
		name: "ls",
		description: "List directory entries. Directories end in a slash.",
		parameters: ls,
		async execute({ path }, api, ctx) {
			const env = requireEnv(api);
			const target = await checkedPath(env, path || ".", ctx, options);
			const entries: FileInfo[] = [];
			let partial = false;
			let visits = 0;
			for await (const item of directoryEntries(env, target, ctx)) {
				if (++visits > entryLimit) {
					partial = true;
					break;
				}
				if (options.resolvePath) {
					try {
						await options.resolvePath(item.path, env, ctx);
					} catch (error) {
						requireContinuation(error, ctx);
						partial = true;
						continue;
					}
				}
				entries.push(item);
			}
			if (entries.length > 200) partial = true;
			const names = entries
				.sort(
					(a, b) =>
						Number(b.kind === "directory") - Number(a.kind === "directory") || a.name.localeCompare(b.name),
				)
				.slice(0, 200)
				.map((item) => item.name + (item.kind === "directory" ? "/" : ""));
			const text =
				names.join("\n") +
				(partial ? "\nListing incomplete. Some entries were unavailable or exceeded the limit." : "");
			return {
				output: [{ type: "text", text: text || "(empty directory)" }],
				details: { count: names.length, partial },
			};
		},
	});
}
