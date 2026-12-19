import { existsSync } from "node:fs";
import type { IntegrationStrategy, Repository, WorktreeReview } from "@tome/shared";
import { HttpError } from "../../../src/http/http-body.js";
import type { commands } from "./revision.js";

type Checkout = ReturnType<typeof commands>;
type Comparison = { integration: WorktreeReview["integration"]; ancestor: string; tree?: string };

async function operations(repo: Checkout) {
	const dir = (await repo.git("rev-parse", "--absolute-git-dir")).trimEnd();
	return ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"].filter(
		(name) => existsSync(`${dir}/${name}`),
	);
}
export async function assertIdle(repo: Checkout) {
	if ((await operations(repo)).length)
		throw new HttpError(409, "Finish the existing Git operation before continuing.");
}
export async function compareBranches(repo: Checkout, base: string, tip: string): Promise<Comparison> {
	const ancestor = (await repo.git("merge-base", base, tip)).trim();
	if (ancestor === tip) return { ancestor, integration: "included" };
	if (ancestor === base) return { ancestor, integration: "linear" };
	const tree = await repo.mergeTree(base, tip);
	if (!tree) return { ancestor, integration: "conflict" };
	const current = (await repo.git("rev-parse", `${base}^{tree}`)).trim();
	return { ancestor, tree, integration: current === tree ? "included" : "diverged" };
}

export async function integrate(
	parent: Checkout,
	child: Checkout,
	base: Repository,
	tip: Repository,
	comparison: Comparison,
	strategy: IntegrationStrategy,
) {
	let target = tip.head;
	if (strategy === "ff-only" && comparison.integration !== "linear")
		throw new HttpError(409, "The branches diverged. Choose merge, squash or rebase.");
	if (strategy === "rebase" && comparison.integration === "diverged") {
		try {
			await child.git("rebase", "--no-autostash", "--no-update-refs", base.head);
		} catch (error) {
			if ((await operations(child)).some((name) => name.startsWith("rebase-"))) {
				await child.git("rebase", "--abort");
				throw new HttpError(
					409,
					"Rebase stopped and was rolled back. Ask the agent to resolve the branch or choose merge.",
				);
			}
			throw error;
		}
		const rebased = await child.status();
		if (rebased.branch !== tip.branch || rebased.files.length)
			throw new HttpError(409, "Inspect the rebased worktree before integrating.");
		target = rebased.head;
	} else if (strategy === "squash" || strategy === "merge") {
		const tree = comparison.tree ?? (await child.git("rev-parse", `${tip.head}^{tree}`)).trim();
		const parents = strategy === "merge" ? ["-p", tip.head] : [];
		const title = `${strategy === "merge" ? "Merge" : "Squash"} ${tip.branch}`;
		target = (await parent.git("commit-tree", tree, "-p", base.head, ...parents, "-m", title)).trim();
	}
	if ((await parent.status()).snapshot !== base.snapshot) throw new HttpError(409, "Parent changed. Inspect again.");
	await parent.git("merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", target);
}
