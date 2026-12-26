import { existsSync } from "node:fs";
import { posix } from "node:path";
import type { IntegrationStrategy, Repository, WorktreeReview } from "@tome/shared";
import { HttpError } from "@tome/spine/http";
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

function overlaps(paths: Set<string>, other: Set<string>) {
	for (const path of paths)
		for (let part = path; part !== "."; part = posix.dirname(part)) if (other.has(part)) return true;
	return false;
}

// Rebase checks out the parent and replays intermediate commits. Either step can replace ignored files.
async function protectIgnored(child: Checkout, base: string, tip: string) {
	const ignored = await child.ignored();
	if (!ignored) return;
	const touched = await child.git(
		"log",
		"--format=",
		"--no-show-signature",
		"--name-only",
		"--no-renames",
		"-m",
		"-z",
		`${base}...${tip}`,
		"--",
	);
	const names = (raw: string) =>
		new Set(
			raw
				.split("\0")
				.filter(Boolean)
				.map((path) => path.replace(/\/$/, "").toLowerCase()),
		);
	const ignoredPaths = names(ignored),
		changedPaths = names(touched);
	if (overlaps(ignoredPaths, changedPaths) || overlaps(changedPaths, ignoredPaths))
		throw new HttpError(409, "Rebase could overwrite ignored files. Move them aside or choose merge or squash.");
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
		await protectIgnored(child, base.head, tip.head);
		if ((await child.status()).snapshot !== tip.snapshot)
			throw new HttpError(409, "The worktree changed. Inspect again.");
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
		if (
			rebased.branch !== tip.branch ||
			rebased.files.length ||
			(await child.git("rev-parse", `${rebased.head}^{tree}`)).trim() !== comparison.tree
		)
			throw new HttpError(409, "Inspect the rebased worktree before integrating.");
		target = rebased.head;
	} else if (strategy === "squash" || strategy === "merge") {
		const tree = comparison.tree ?? (await child.git("rev-parse", `${tip.head}^{tree}`)).trim();
		const parents = strategy === "merge" ? ["-p", tip.head] : [];
		const title = `${strategy === "merge" ? "Merge" : "Squash"} ${tip.branch}`;
		target = (await parent.git("commit-tree", tree, "-p", base.head, ...parents, "-m", title)).trim();
	}
	if ((await parent.status()).snapshot !== base.snapshot) throw new HttpError(409, "Parent changed. Inspect again.");
	await parent.git("merge", "--ff-only", "--no-squash", "--no-autostash", "--no-overwrite-ignore", target);
}
