import { createHash } from "node:crypto";
import { join } from "node:path";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { integrate, compareBranches, assertIdle } from "./integration.js";
import type { WorktreeRequest, WorktreeReview } from "@tome/shared";
import { HttpError } from "@tome/kit/http";
import { checkoutInUse, discardRisk, validateCheckout } from "./checkout.js";
import { closeChatTerminals } from "../../execution/server/terminals.js";
import { patchOptions, commands } from "./revision.js";

export async function completedWork(
	{ db, runtime, computer }: Pick<AppContext, "db" | "runtime" | "computer">,
	project: string,
	channel: string | null,
	root: string,
	id: string,
	changing: Set<string>,
	action?: WorktreeRequest,
) {
	const folder = join(db.workspacesDir, `tree-${id}`);
	const inspect = async () => {
		const run = await db.getSubagent(id);
		if (
			!run ||
			!/^sub-[a-zA-Z0-9-]+$/.test(id) ||
			run.checkoutRemoved ||
			run.branch !== `tome/${id}` ||
			run.parentChannelId !== channel ||
			run.parentAgentId !== project ||
			run.targetAgentId !== project
		)
			throw new HttpError(404, "No matching worktree.");
		if (run.status === "running" || run.status === "waiting_approval")
			throw new HttpError(409, "Wait for the subagent to finish.");
		const assignment = await db.sqlite.get<{ folder: string }>(
			"SELECT folder FROM tome_app_checkouts WHERE channel=?",
			run.childChannelId,
		);
		if (assignment?.folder !== folder || root === folder) throw new HttpError(409, "The checkout changed.");
		await validateCheckout(root, folder, run.branch).catch(() => {
			throw new HttpError(409, "Check the assigned branch and worktree.");
		});
		const parent = commands(root);
		const child = commands(folder);
		const [base, tip, shared] = await Promise.all([
			parent.status(),
			child.status(),
			checkoutInUse(db, folder, run.childChannelId),
		]);
		if (action) await Promise.all([assertIdle(parent), assertIdle(child)]);
		const snapshot = createHash("sha256").update(base.snapshot).update(tip.snapshot).digest("hex");
		if (action && action.snapshot !== snapshot) throw new HttpError(409, "Files or commits changed. Inspect again.");
		const dirty = tip.files.length ? "Commit or save away the subagent’s edits first." : undefined;
		const sharedReason = shared ? "Another conversation or project uses this worktree." : undefined;
		const discardBlocked =
			sharedReason ?? dirty ?? (!action || action.kind === "discard" ? await discardRisk(child) : undefined);
		if (action?.kind === "discard" && discardBlocked) throw new HttpError(409, discardBlocked);
		return { run, parent, child, base, tip, shared, snapshot, dirty, sharedReason, discardBlocked };
	};
	if (changing.has(root) || changing.has(folder)) throw new HttpError(409, "Another repository operation is active.");
	changing.add(root);
	changing.add(folder);
	try {
		const { run, parent, child, base, tip, shared, snapshot, dirty, sharedReason, discardBlocked } = await inspect();
		const comparison = await compareBranches(parent, base.head, tip.head);
		const { ancestor, integration } = comparison;
		const blocked =
			dirty ??
			(base.files.length
				? "Save the parent’s local changes first."
				: base.branch === "(detached)"
					? "Switch the parent to a branch."
					: undefined);
		const canResolve =
			!blocked && !shared && !run.readOnly && (integration === "conflict" || integration === "diverged");
		const integrateBlocked =
			blocked ??
			(integration === "included"
				? "Already integrated."
				: integration === "conflict"
					? "Merge conflicts need to be resolved in the subagent worktree."
					: undefined);
		if (!action) {
			const patch = await child.git("diff", ...patchOptions, ancestor, "--");
			return {
				snapshot,
				patch,
				files: tip.files.map((file) => file.path),
				head: tip.head,
				integration,
				canResolve,
				branch: base.branch,
				...(integrateBlocked !== undefined && { integrateBlocked }),
				...(discardBlocked !== undefined && { discardBlocked }),
			} satisfies WorktreeReview;
		}
		if (action.kind === "resolve") {
			if (!canResolve)
				throw new HttpError(409, sharedReason ?? blocked ?? "This worktree cannot accept a resolution request.");
			const writer = await db.getChannel(run.childChannelId);
			if (
				!writer ||
				writer.agentId !== project ||
				writer.parentChannelId !== channel ||
				writer.startedBy !== "subagent"
			)
				throw new HttpError(409, "Check the subagent thread.");
			await runtime.sendMessage(writer.id, {
				delivery: "reject",
				content: `Resolve the integration in your assigned worktree only. Merge parent commit ${base.head} into this branch, preserve both sets of changes, resolve conflicts, run the relevant checks and commit the result here. Report any uncertainty. Do not modify the parent checkout, push, or integrate into the parent branch.`,
			});
		} else if (action.kind === "integrate") {
			if (integrateBlocked) throw new HttpError(409, integrateBlocked);
			if (sharedReason && action.strategy === "rebase") throw new HttpError(409, sharedReason);
			await integrate(parent, child, base, tip, comparison, action.strategy ?? "ff-only");
		} else {
			// Windows cannot remove a shell's working directory. A shell may also save files on exit.
			const terminals = await Promise.allSettled([
				computer.closeTerminal(folder),
				closeChatTerminals(db.dataDir, run.childChannelId, folder),
			]);
			if (terminals.some((result) => result.status === "rejected"))
				console.warn("A terminal could not be closed while discarding its worktree.");
			await inspect();
			await parent.git("worktree", "remove", "--", folder);
			await db.sqlite.run(
				"UPDATE tome_app_checkouts SET folder='' WHERE channel=? AND folder=?",
				run.childChannelId,
				folder,
			);
			await db.sqlite.run("DELETE FROM tome_app_verification WHERE folder=?", folder);
		}
		return { ok: true };
	} finally {
		changing.delete(root);
		changing.delete(folder);
	}
}
