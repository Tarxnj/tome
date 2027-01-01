import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { BACKGROUND_CONTEXT as ctx } from "@tome/kit/context";
import type { ExecutionEnv } from "@tome/environments";
import { remotePath } from "../../execution/server/remote-workspace.js";
import type { Agent } from "@tome/shared";
import { approvalDigest, machineScope, approvalScope, matchesApprovalRule } from "../../approvals/server/policy.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { assertWithinWorkspace } from "../../../src/security.js";

export async function permitsWorkspaceRead(db: TomeDb, agent: Agent, channelId: string | null, path: string) {
	if (channelId === "" || !agent.enabledTools.includes("read")) return false;
	const mode = (channelId ? (await db.getChannel(channelId))?.approvalMode : undefined) ?? agent.toolPolicy;
	if (mode === "ask_always") return false;
	const rules = await db.approvals.listRules();
	if (!rules.length) return true;
	const scopes = [approvalScope("read", { path }, agent.workspaceDir)];
	const machine = agent.projectMachine;
	if (machine)
		for (const args of [{ path }, { file_path: path }])
			scopes.push(machineScope(machine, "read", approvalDigest(machine, agent.workspaceDir, args)));
	return !rules.some(
		(rule) => rule.decision !== "allow" && scopes.some((scope) => matchesApprovalRule(rule, agent.id, "read", scope)),
	);
}

// null means the file does not exist. An unavailable or restricted file is never an empty baseline.
export async function readWorkspaceText(
	db: TomeDb,
	agent: Agent,
	channelId: string | null,
	path: string,
	maxBytes: number,
	env?: ExecutionEnv,
): Promise<string | null | undefined> {
	if (!(await permitsWorkspaceRead(db, agent, channelId, path))) return;
	if (agent.projectMachine) {
		if (!env || env.id !== `ssh:${agent.projectMachine}` || env.cwd !== agent.workspaceDir) return;
		try {
			const remote = await remotePath(env, path);
			const info = await env.fileInfo(remote, ctx);
			if (!info.ok) return info.error.code === "not_found" ? null : undefined;
			if (info.value.kind !== "file" || info.value.size > maxBytes) return;
			const result = await env.openBinaryReader(remote, { noFollow: true }, ctx);
			if (!result.ok) return;
			const reader = result.value;
			try {
				const data = await reader.read(0, maxBytes + 1, ctx);
				if (!data.ok || data.value.length !== info.value.size) return;
				const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data.value);
				return text.includes("\0") ? undefined : text;
			} finally {
				await reader.close(ctx);
			}
		} catch {
			return;
		}
	}
	let fd: number | undefined;
	try {
		if (assertWithinWorkspace(agent.workspaceDir, path, db.sensitiveInternalPaths(), db) !== path) return;
		fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) return;
		const bytes = Buffer.alloc(stat.size + 1);
		if (readSync(fd, bytes, 0, bytes.length, 0) !== stat.size) return;
		const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, stat.size));
		if (!text.includes("\0")) return text;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
	return undefined;
}
