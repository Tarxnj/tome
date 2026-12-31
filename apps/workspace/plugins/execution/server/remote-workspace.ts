import { posix, win32 } from "node:path";
import { getOrThrow, type ExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import type { TomeDb } from "../../../src/storage/database.js";
import type { Agent } from "@tome/shared";

export class WorkspaceUnavailable extends Error {}

const coding = new Set(["bash", "write", "edit", "read", "ls", "grep", "find"]);
const localOnly = new Set(["powershell", "send_file", "save_tool"]);
export function remoteTerminalsEnabled(agent: Agent, root?: string) {
	return (
		!!root?.startsWith("/") &&
		agent.kind === "project" &&
		process.env.TOME_REMOTE_TMUX !== "0" &&
		agent.enabledTools.includes("remote_command") &&
		agent.enabledTools.includes("terminal")
	);
}
export function onMachine(db: TomeDb, agent: Agent, machine = agent.projectMachine) {
	if (!machine) return agent;
	const root = db.ssh.root(machine);
	return {
		...agent,
		projectMachine: machine,
		workspaceDir: root ?? agent.workspaceDir,
		enabledTools: agent.enabledTools.filter((name) =>
			name === "terminal"
				? machine === agent.projectMachine && remoteTerminalsEnabled(agent, root)
				: !localOnly.has(name) && (!coding.has(name) || !!root),
		),
	};
}
export function isRemote(env?: ExecutionEnv): env is ExecutionEnv {
	return !!env?.id.startsWith("ssh:");
}
export function remotePaths(cwd: string) {
	return /^[a-z]:[\\/]/i.test(cwd) ? win32 : posix;
}
export async function remotePath(env: ExecutionEnv, path: string, ctx: Context = BACKGROUND_CONTEXT) {
	const paths = remotePaths(env.cwd);
	const absolute = paths.resolve(env.cwd, path);
	const relative = paths.relative(env.cwd, absolute);
	if (
		paths.isAbsolute(relative) ||
		relative === ".." ||
		relative.startsWith(`..${paths.sep}`) ||
		path.includes("\0") ||
		(paths === win32 && (relative.includes(":") || /[. ](?:\\|$)/.test(relative)))
	)
		throw new Error("Choose a path in the remote workspace.");
	let current = env.cwd;
	for (const part of ["", ...relative.split(paths.sep).filter(Boolean)]) {
		current = paths.join(current, part);
		const info = await env.fileInfo(current, ctx);
		if (part && !info.ok && info.error.code === "not_found") break;
		const { kind } = getOrThrow(info);
		if (kind === "symlink") throw new Error("Remote file tools cannot follow symbolic links.");
		if (!part && kind !== "directory") throw new Error("Choose an existing remote folder.");
	}
	return absolute;
}
