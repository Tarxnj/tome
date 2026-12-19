import { posix } from "node:path";
import { getOrThrow, type FileListEntry, type ExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT, type Context } from "@tome/core/context";
import { Type } from "typebox";
import { type Agent, readSchema } from "@tome/shared";

export class WorkspaceUnavailable extends Error {}

const roots = Type.Record(Type.String(), Type.String({ pattern: "^/[^\\x00]*$" }));
const coding = new Set(["bash", "write", "edit", "read", "ls", "grep", "find"]);
const localOnly = new Set(["terminal", "send_file", "save_tool"]);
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
	const base = getOrThrow(await env.fileInfo(path, ctx));
	let entries: readonly FileListEntry[];
	if (base.kind === "file") entries = [base];
	else {
		if (!env.listFiles) throw new Error("This execution environment cannot list files.");
		entries = getOrThrow(
			await env.listFiles(path, { maxEntries: 5000, exclude: ["node_modules", "dist", ".git"] }, ctx),
		).entries;
	}
	const found: string[] = [];
	for (const entry of entries) {
		if (entry.kind !== "file") continue;
		const file = posix.resolve(path, entry.path);
		const name = posix.relative(env.cwd, file);
		if (typeof match === "string") {
			const key = match.includes("/") ? name : posix.basename(name);
			if (/[*?]/.test(match) ? posix.matchesGlob(key, match) : key.toLowerCase().includes(match.toLowerCase()))
				found.push(name);
		} else {
			const info = await env.fileInfo(file, ctx);
			if (!info.ok || info.value.kind !== "file" || info.value.size > 1024 * 1024) continue;
			const text = await env.readTextFile(file, ctx);
			if (!text.ok) continue;
			for (const [i, line] of text.value.split("\n").entries()) {
				if (match.test(line)) found.push(`${name}:${i + 1}: ${line.slice(0, 220)}`);
				if (found.length >= cap) break;
			}
		}
		if (found.length >= cap) break;
	}
	return {
		output: [{ type: "text" as const, text: found.join("\n") || "No matches." }],
		details: { count: found.length },
	};
}
