import { inlineImageFormats } from "@tome/shared";
import { isRemote, remoteSearch } from "../../execution/server/remote-workspace.js";
import { createSearchMatcher, SearchPatternTimeout } from "../../execution/server/search-pattern.js";
import { getOrThrow } from "@tome/environments";
import { readStableFile } from "@tome/spine/files";
import { saveAttachment, sharedFile } from "../../attachments/server/save-attachment.js";
import { type Dirent, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, matchesGlob, relative, sep } from "node:path";
import { defineTool } from "@tome/agent";
import { createEditTool, createReadTool } from "@tome/tools";
import { workspaceWriteTool } from "./write-diff.js";
import { Type } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { assertWithinWorkspace } from "../../../src/security.js";

function guessMimeFromExt(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	const raster = inlineImageFormats[ext];
	if (raster) return raster;
	switch (ext) {
		case ".svg":
			return "image/svg+xml";
		case ".pdf":
			return "application/pdf";
		case ".docx":
			return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
		case ".xlsx":
			return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
		case ".pptx":
			return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
		case ".json":
			return "application/json";
		case ".csv":
			return "text/csv";
		case ".md":
			return "text/markdown";
		case ".html":
			return "text/html";
		case ".txt":
		case ".log":
			return "text/plain";
		default:
			return "application/octet-stream";
	}
}

function compileSafeSearchRegex(pattern: string): RegExp {
	const escapeLiteral = (raw: string) => new RegExp(raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
	if (pattern.length > 200) return escapeLiteral(pattern);
	const hasNestedQuantifiers = /\([^)]*[+*?][^)]*\)[+*?{]/.test(pattern);
	if (hasNestedQuantifiers) return escapeLiteral(pattern);
	try {
		return new RegExp(pattern, "i");
	} catch {
		return escapeLiteral(pattern);
	}
}

export function fileTools({ db, resolveToolContext: context }: ExtensionHost) {
	const scope = { dataDir: db.dataDir, workspacesDir: db.workspacesDir };
	const readTool = createReadTool();
	const writeTool = workspaceWriteTool(db);
	const editTool = createEditTool();

	const grepTool = defineTool({
		name: "grep",
		description: "Search for a text or regex pattern across files inside the agent's workspace.",
		parameters: Type.Object({
			pattern: Type.String({ description: "Text or regular expression to search for" }),
			path: Type.Optional(Type.String({ description: "Optional subfolder or file relative to workspace" })),
			maxResults: Type.Optional(Type.Number({ description: "Maximum matching lines (default 60)" })),
		}),
		execute: async (args, api, ctx) => {
			if (isRemote(api.env))
				return remoteSearch(
					api.env,
					args.path ?? api.env.cwd,
					args.maxResults ?? 60,
					compileSafeSearchRegex(args.pattern),
					ctx,
				);
			const { workspaceDir: root } = await context(api);
			const blockedRoots = db.sensitiveInternalPaths();
			const target = assertWithinWorkspace(root, args.path || ".", blockedRoots, scope);
			const maxResults = Math.min(Math.max(args.maxResults ?? 60, 1), 200);
			const regex = compileSafeSearchRegex(args.pattern);
			let matcher: ReturnType<typeof createSearchMatcher> | undefined;

			const matches: string[] = [];
			let scannedFiles = 0;
			let partial = false;
			let patternTimedOut = false;
			const walk = async (candidate: string, depth: number): Promise<void> => {
				ctx.abortSignal?.throwIfAborted();
				if (depth > 8 || scannedFiles >= 1000) {
					partial = true;
					return;
				}
				let safePath: string;
				let info: ReturnType<typeof lstatSync>;
				try {
					safePath = assertWithinWorkspace(root, candidate, blockedRoots, scope);
					info = lstatSync(safePath);
				} catch (error) {
					if (!depth) throw error;
					partial = true;
					return;
				}
				if (info.isSymbolicLink()) return;
				if (info.isFile()) {
					if (info.size > 1024 * 1024) {
						if (!depth) throw new Error("The requested file exceeds the 1 MiB search limit.");
						partial = true;
						return;
					}
					scannedFiles++;
					let text: string;
					try {
						text = readFileSync(safePath, "utf8");
					} catch (error) {
						if (!depth) throw error;
						partial = true;
						return;
					}
					matcher ??= createSearchMatcher(regex, ctx);
					const lines = await matcher.matchLines(text, maxResults - matches.length);
					const rel = relative(root, safePath).split(sep).join("/") || basename(safePath);
					for (const line of lines) {
						if (matches.length >= maxResults) {
							partial = true;
							break;
						}
						matches.push(`${rel}:${line.line}: ${line.text}`);
					}
					return;
				}
				if (!info.isDirectory()) return;
				let entries: Dirent[];
				try {
					entries = readdirSync(safePath, { withFileTypes: true });
				} catch (error) {
					if (!depth) throw error;
					partial = true;
					return;
				}
				for (const entry of entries) {
					if (matches.length >= maxResults || scannedFiles >= 1000) {
						partial = true;
						break;
					}
					if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
					if (entry.isSymbolicLink()) continue;
					if (entry.isDirectory() || entry.isFile()) {
						await walk(join(safePath, entry.name), depth + 1);
					}
				}
			};
			try {
				await walk(target, 0);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				if (!(error instanceof SearchPatternTimeout)) throw error;
				patternTimedOut = true;
				partial = true;
			} finally {
				await matcher?.close();
			}
			let text = matches.length > 0 ? matches.join("\n") : `No matches found for "${args.pattern}".`;
			if (partial) text += "\nSearch incomplete. Some paths were unreadable or exceeded the search limits.";
			if (patternTimedOut) text += " The pattern exceeded the one second matching limit. Simplify the pattern.";
			return { output: [{ type: "text", text }], details: { matchCount: matches.length } };
		},
	});

	const findTool = defineTool({
		name: "find",
		description: "Find files by filename substring or glob-like pattern inside the agent's workspace.",
		parameters: Type.Object({
			query: Type.String({
				description: "Filename substring or wildcard pattern, such as report, *.ts or reports/*.csv",
			}),
			path: Type.Optional(Type.String({ description: "Optional subfolder inside workspace" })),
			maxResults: Type.Optional(Type.Number({ description: "Maximum files returned (default 80)" })),
		}),
		execute: async (args, api, ctx) => {
			if (isRemote(api.env))
				return remoteSearch(api.env, args.path ?? api.env.cwd, args.maxResults ?? 80, args.query, ctx);
			const { workspaceDir: root } = await context(api);
			const blockedRoots = db.sensitiveInternalPaths();
			const target = assertWithinWorkspace(root, args.path || ".", blockedRoots, scope);
			const maxResults = Math.min(Math.max(args.maxResults ?? 80, 1), 250);
			const needle = args.query.toLowerCase();
			const wildcard = /[*?]/.test(needle);
			const includePath = needle.includes("/");
			const found: string[] = [];
			let scanned = 0;
			let partial = false;

			const walk = (dir: string, depth: number) => {
				if (depth > 8 || scanned >= 5000 || found.length >= maxResults) {
					partial = true;
					return;
				}
				let safeDir: string;
				let entries: Dirent[];
				try {
					safeDir = assertWithinWorkspace(root, dir, blockedRoots, scope);
					entries = readdirSync(safeDir, { withFileTypes: true });
				} catch (error) {
					if (!depth) throw error;
					partial = true;
					return;
				}
				for (const entry of entries) {
					if (found.length >= maxResults || scanned >= 5000) {
						partial = true;
						break;
					}
					if (entry.name === ".git" || entry.name === "node_modules" || entry.isSymbolicLink()) continue;
					scanned++;
					const full = join(safeDir, entry.name);
					const rel = relative(root, full).split(sep).join("/");
					const match = wildcard
						? matchesGlob(
								(includePath ? relative(target, full).split(sep).join("/") : entry.name).toLowerCase(),
								needle,
							)
						: rel.toLowerCase().includes(needle);
					if (!match && !entry.isDirectory()) continue;
					try {
						assertWithinWorkspace(root, full, blockedRoots, scope);
					} catch {
						partial = true;
						continue;
					}
					if (match) found.push(rel);
					if (entry.isDirectory()) walk(full, depth + 1);
				}
			};
			walk(target, 0);
			let text = found.length > 0 ? found.join("\n") : `No files matched "${args.query}".`;
			if (partial) text += "\nSearch incomplete. Some paths were unreadable or exceeded the search limits.";
			return { output: [{ type: "text", text }], details: { count: found.length } };
		},
	});

	const lsTool = defineTool({
		name: "ls",
		description: "List files and directories inside the agent's workspace.",
		parameters: Type.Object({
			path: Type.Optional(Type.String({ description: "Relative path inside workspace (defaults to root)" })),
		}),
		execute: async (args, api, ctx) => {
			if (isRemote(api.env)) {
				const names = getOrThrow(await api.env.listDir(args.path ?? ".", ctx))
					.slice(0, 200)
					.map((item) => item.name + (item.kind === "directory" ? "/" : ""));
				return {
					output: [{ type: "text", text: names.join("\n") || "(empty directory)" }],
					details: { count: names.length },
				};
			}
			const { workspaceDir: root } = await context(api);
			const target = assertWithinWorkspace(root, args.path || ".", db.sensitiveInternalPaths(), scope);
			const entries = readdirSync(target, { withFileTypes: true })
				.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
				.slice(0, 200)
				.map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
			return {
				output: [{ type: "text", text: entries.length > 0 ? entries.join("\n") : "(empty directory)" }],
				details: { count: entries.length },
			};
		},
	});

	const sendFileTool = defineTool({
		name: "send_file",
		description:
			'Share a workspace file as a downloadable chat card. For an installable widget or panel, share self-contained HTML starting with <!-- tome {"id":"my-view","name":"My view","views":["widget","panel"]} -->. Installed views can use window.tome.view, .theme, .state and .save(json), without account or host access. In a running widget in chat, window.tome.offerDraft?.(text) suggests plain text for user review. Only the user can add or send it.',
		parameters: Type.Object({
			path: Type.String({ description: "Path to the file inside this agent's workspace" }),
			label: Type.Optional(Type.String({ description: "Optional display filename" })),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir: root } = await context(api);
			const canonical = assertWithinWorkspace(root, args.path, db.sensitiveInternalPaths(), scope);
			const data = await readStableFile(canonical, 20);
			const filename = args.label?.trim() || basename(canonical);
			const mimeType = guessMimeFromExt(canonical);
			const attachment = await saveAttachment(
				db,
				{ origin: "artifact", channelId: ctx.channelId || null, filename, mimeType },
				data,
			);
			return {
				output: [{ type: "text", text: `Shared file "${attachment.filename}" (${attachment.url})` }],
				details: { attachment: sharedFile(attachment) },
			};
		},
	});

	return [editTool, findTool, grepTool, lsTool, readTool, sendFileTool, writeTool];
}
