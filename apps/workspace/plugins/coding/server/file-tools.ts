import { checkLabel } from "@tome/shared";
import { startCheck } from "../../git/server/revision.js";
import { followCommand, type PreviewTarget } from "../../preview/server/output-watcher.js";
import { isRemote, remoteSearch } from "../../execution/server/remote-workspace.js";
import { getOrThrow } from "@tome/environments";
import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	type Dirent,
	fstatSync,
	lstatSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	writeFileSync,
} from "node:fs";
import { basename, extname, join, matchesGlob, relative, sep } from "node:path";
import { defineTool, type ToolExecutionApi } from "@tome/agent";
import { createBashTool, createEditTool, createReadTool } from "@tome/tools";
import { workspaceWriteTool } from "./write-diff.js";
import { Type } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
import { assertWithinWorkspace, scrubbedChildEnv } from "../../../src/security.js";

const MAX_SHARED_FILE_BYTES = 20 * 1024 * 1024;

function guessMimeFromExt(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	switch (ext) {
		case ".png":
			return "image/png";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".webp":
			return "image/webp";
		case ".gif":
			return "image/gif";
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

export function workspaceTools(
	preview: PreviewTarget | undefined,
	db: TomeDb,
	context: (api: ToolExecutionApi) => Promise<{
		workspaceDir: string;
		ctx: { channelId: string };
		agent?: { projectMachine?: string | null } | undefined;
	}>,
	git = true,
) {
	const scope = { dataDir: db.dataDir, workspacesDir: db.workspacesDir };
	const readTool = createReadTool();
	const writeTool = workspaceWriteTool(db);
	const editTool = createEditTool();
	const shell = createBashTool({
		prepare: (execution, api) => {
			if (isRemote(api.env)) return;
			execution.env = scrubbedChildEnv();
			execution.inheritEnv = false;
		},
	});

	const bashTool: typeof shell = {
		...shell,
		async execute(args, api, execution) {
			if (isRemote(api.env)) return shell.execute(args, api, execution);
			const label = git && !db.isolateWorkspaces ? checkLabel(args.command) : undefined;
			const follow = preview && /(?:[.](?:html?|pdf)|package\.json)\b/i.test(args.command);
			if (!label && !follow) return shell.execute(args, api, execution);
			const { workspaceDir, ctx, agent } = await context(api);
			const done = follow ? followCommand(preview, ctx.channelId, workspaceDir, args.command) : undefined;
			const report = () => console.warn("Could not record the project check.");
			const finish =
				label && agent?.projectMachine === "" ? await startCheck(db, workspaceDir, label).catch(report) : undefined;
			let exit: number | null = null;
			try {
				const result = await shell.execute(args, api, execution);
				const output = "structuredOutput" in result ? result.structuredOutput : null;
				if (output && typeof output === "object" && "exitCode" in output && typeof output.exitCode === "number")
					exit = output.exitCode;
				return result;
			} finally {
				done?.();
				if (finish) await finish(exit).catch(report);
			}
		},
	};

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

			const matches: string[] = [];
			let scannedFiles = 0;
			let partial = false;
			const walk = (candidate: string, depth: number) => {
				if (depth > 8 || scannedFiles >= 1000) {
					partial = true;
					return;
				}
				if (matches.length >= maxResults) return;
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
					try {
						const lines = readFileSync(safePath, "utf8").split("\n");
						const rel = relative(root, safePath).split(sep).join("/") || basename(safePath);
						for (const [i, line] of lines.entries()) {
							if (matches.length >= maxResults) break;
							if (regex.test(line)) {
								matches.push(`${rel}:${i + 1}: ${line.slice(0, 220)}`);
							}
						}
					} catch (error) {
						if (!depth) throw error;
						partial = true;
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
					if (matches.length >= maxResults) break;
					if (scannedFiles >= 1000) {
						partial = true;
						break;
					}
					if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist") continue;
					if (entry.isSymbolicLink()) continue;
					if (entry.isDirectory() || entry.isFile()) {
						walk(join(safePath, entry.name), depth + 1);
					}
				}
			};
			walk(target, 0);
			let text = matches.length > 0 ? matches.join("\n") : `No matches found for "${args.pattern}".`;
			if (partial) text += "\nSearch incomplete. Some paths were unreadable or exceeded the search limits.";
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
				if (depth > 8 || scanned >= 5000) {
					partial = true;
					return;
				}
				if (found.length >= maxResults) return;
				let safeDir: string;
				try {
					safeDir = assertWithinWorkspace(root, dir, blockedRoots, scope);
				} catch {
					return;
				}
				let entries: Dirent[];
				try {
					entries = readdirSync(safeDir, { withFileTypes: true });
				} catch (error) {
					if (!depth) throw error;
					partial = true;
					return;
				}
				for (const entry of entries) {
					if (found.length >= maxResults) break;
					if (scanned >= 5000) {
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
			'Share a workspace file as a downloadable chat card. For an installable widget or panel, share self-contained HTML starting with <!-- tome {"id":"my-view","name":"My view","views":["widget","panel"]} -->. Installed views can use window.tome.view, .theme, .state and .save(json), without account or host access.',
		parameters: Type.Object({
			path: Type.String({ description: "Path to the file inside this agent's workspace" }),
			label: Type.Optional(Type.String({ description: "Optional display filename" })),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir: root } = await context(api);
			const canonical = assertWithinWorkspace(root, args.path, db.sensitiveInternalPaths(), scope);
			const fd = openSync(canonical, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
			let data: Buffer;
			let sizeBytes: number;
			try {
				const stat = fstatSync(fd);
				if (!stat.isFile()) throw new Error("Only regular files can be shared.");
				if (stat.size > MAX_SHARED_FILE_BYTES) {
					throw new Error("File exceeds the 20 MB sharing limit.");
				}
				sizeBytes = stat.size;
				data = Buffer.allocUnsafe(sizeBytes);
				let offset = 0;
				while (offset < sizeBytes) {
					const n = readSync(fd, data, offset, sizeBytes - offset, offset);
					if (n <= 0) break;
					offset += n;
				}
				if (offset < sizeBytes) data = data.subarray(0, offset);
			} finally {
				closeSync(fd);
			}
			const filename = args.label?.trim() || basename(canonical);
			const mimeType = guessMimeFromExt(canonical);
			const destName = `${Date.now()}-${randomUUID().slice(0, 8)}-${filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
			const destPath = join(db.attachmentsDir, destName);
			writeFileSync(destPath, data, { mode: 0o600 });
			const attachment = await db.createAttachment({
				origin: "artifact",
				channelId: ctx.channelId || null,
				filename,
				mimeType,
				sizeBytes: data.length,
				modality: mimeType.startsWith("image/") ? "image" : "document",
				diskPath: destPath,
			});
			return {
				output: [{ type: "text", text: `Shared file "${attachment.filename}" (${attachment.url})` }],
				details: {
					attachment: {
						id: attachment.id,
						filename: attachment.filename,
						mimeType: attachment.mimeType,
						sizeBytes: attachment.sizeBytes,
						modality: attachment.modality,
						url: attachment.url,
					},
				},
			};
		},
	});

	return { bashTool, editTool, findTool, grepTool, lsTool, readTool, sendFileTool, writeTool };
}
