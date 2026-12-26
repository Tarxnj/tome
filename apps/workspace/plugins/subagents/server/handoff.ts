import { resolve } from "node:path";
import type { Agent } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { matchesApprovalRule } from "../../approvals/server/policy.js";
import { readWorkspaceText } from "../../coding/server/read-text.js";
import { requireWork } from "../../execution/server/machine-work.js";
import { machines } from "../../execution/server/machines.js";
import { createRemoteFile } from "../../execution/server/remote-transfer.js";
import { remotePath, remoteRoot } from "../../execution/server/remote-workspace.js";

export async function carryReport(db: TomeDb, source: Agent, channelId: string, machine: string, path: string) {
	const root = remoteRoot(machine);
	const targets = machines();
	const target = targets.get(machine);
	if (!root || !target || db.isolateWorkspaces || machine === source.projectMachine)
		throw new Error("Choose a different configured machine with a workspace.");
	if (path.split("/").some((part) => !part || part.startsWith(".")) || path.includes("\\"))
		throw new Error("Choose a relative, non-hidden workspace file.");
	const rules = await db.approvals.listRules();
	if (rules.some((rule) => rule.decision !== "allow" && matchesApprovalRule(rule, source.id, "write", path)))
		throw new Error("Writing this file is restricted.");
	const from = source.projectMachine;
	await requireWork(db, source.id, machine);
	if (from) await requireWork(db, source.id, from);
	const current = from && remoteRoot(from) ? targets.get(from)?.environment(source.workspaceDir) : undefined;
	const destination = target.environment(root);
	try {
		const text = await readWorkspaceText(
			db,
			source,
			channelId,
			resolve(source.workspaceDir, path),
			256 * 1024,
			current,
		);
		if (text == null) throw new Error("Choose a readable text file up to 256 KiB.");
		await createRemoteFile(destination, await remotePath(destination, path), Buffer.from(text));
	} finally {
		await Promise.all([current?.cleanup(), destination.cleanup()]);
	}
}
