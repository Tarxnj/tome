import { posix } from "node:path";
import { getOrThrow, type FileListEntry, type ExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT, type Context } from "@tome/spine/context";
import { Type } from "typebox";
import { type Agent, readSchema } from "@tome/shared";
import { createSearchMatcher, SearchPatternTimeout } from "./search-pattern.js";

export class WorkspaceUnavailable extends Error {}

const roots = Type.Record(Type.String(), Type.String({ pattern: "^/[^\\x00]*$" }));
const coding = new Set(["bash", "write", "edit", "read", "ls", "grep", "find"]);
const localOnly = new Set(["powershell", "terminal", "send_file", "save_tool"]);
export function remoteRoot(machine?: string) {
	if (!machine || !process.env.TOME_MACHINE_ROOTS) return;
	const configured = readSchema(roots, JSON.parse(process.env.TOME_MACHINE_ROOTS));
	const root = Object.hasOwn(configured, machine) ? configured[machine] : undefined;
	return root ? posix.resolve(root) : undefined;
}
export function onMachine(agent: Agent, machine = agent.projectMachine) {
	if (!machine) return agent;
	const root = remoteRoot(machine);
	return {
		...agent,
		projectMachine: machine,
		workspaceDir: root ?? agent.workspaceDir,
		enabledTools: agent.enabledTools.filter((name) => !localOnly.has(name) && (!coding.has(name) || !!root)),
	};
}
export function isRemote(env?: ExecutionEnv): env is ExecutionEnv {
	return !!env?.id.startsWith("ssh:");
}
export async function remotePath(env: ExecutionEnv, path: string, ctx: Context = BACKGROUND_CONTEXT) {
	const absolute = posix.resolve(env.cwd, path);
	const relative = posix.relative(env.cwd, absolute);
	if (relative === ".." || relative.startsWith("../") || path.includes("\0"))
		throw new Error("Choose a path in the remote workspace.");
	let current = env.cwd;
	for (const part of relative.split("/")) {
		current = posix.join(current, part);
		const info = await env.fileInfo(current, ctx);
		if (!info.ok && info.error.code === "not_found") break;
		if (getOrThrow(info).kind === "symlink") throw new Error("Remote file tools cannot follow symbolic links.");
	}
	return absolute;
}

export async function remoteSearch(env: ExecutionEnv, path: string, max: number, match: string | RegExp, ctx: Context) {
	const cap = Math.min(250, Math.max(1, max));
	const source = await env.fileInfo(path, ctx);
	const base = getOrThrow(source);
	let entries: readonly FileListEntry[];
	let partial = false;
	if (base.kind === "file") entries = [base];
	else {
		if (!env.listFiles) throw new Error("This execution environment cannot list files.");
		const listing = getOrThrow(
			await env.listFiles(path, { maxEntries: 5000, exclude: ["node_modules", "dist", ".git"] }, ctx),
		);
		entries = listing.entries;
		partial = listing.truncated;
	}
	const found: string[] = [];
	let matcher: ReturnType<typeof createSearchMatcher> | undefined;
	let patternTimedOut = false;
	try {
		for (const [entryIndex, entry] of entries.entries()) {
			ctx.abortSignal?.throwIfAborted();
			if (entry.kind !== "file") continue;
			const file = posix.resolve(base.path, entry.path);
			const name = posix.relative(env.cwd, file);
			if (typeof match === "string") {
				const key = match.includes("/") ? entry.path : posix.basename(name);
				const needle = match.toLowerCase();
				if (
					/[*?]/.test(needle) ? posix.matchesGlob(key.toLowerCase(), needle) : name.toLowerCase().includes(needle)
				)
					found.push(name);
			} else {
				const info = base.kind === "file" ? source : await env.fileInfo(file, ctx);
				if (!info.ok && info.error.code === "aborted") throw info.error;
				if (!info.ok || info.value.kind !== "file" || info.value.size > 1024 * 1024) {
					if (base.kind === "file") throw new Error("The requested file exceeds the 1 MiB search limit.");
					partial = true;
					continue;
				}
				const text = await env.readTextFile(file, ctx);
				if (!text.ok) {
					if (base.kind === "file" || text.error.code === "aborted") throw text.error;
					partial = true;
					continue;
				}
				matcher ??= createSearchMatcher(match, ctx);
				const lines = await matcher.matchLines(text.value, cap - found.length);
				for (const line of lines) {
					if (found.length >= cap) {
						partial = true;
						break;
					}
					found.push(`${name}:${line.line}: ${line.text}`);
				}
			}
			if (found.length >= cap) {
				if (entryIndex < entries.length - 1) partial = true;
				break;
			}
		}
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		if (!(error instanceof SearchPatternTimeout)) throw error;
		patternTimedOut = true;
		partial = true;
	} finally {
		await matcher?.close();
	}
	let text = found.join("\n") || "No matches.";
	if (partial) text += "\nSearch incomplete. Some paths were unreadable or exceeded the search limits.";
	if (patternTimedOut) text += " The pattern exceeded the one second matching limit. Simplify the pattern.";
	return {
		output: [{ type: "text" as const, text }],
		details: { count: found.length },
	};
}
