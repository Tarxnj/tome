import { createHash } from "node:crypto";
import { HttpError } from "@tome/kit/http";
import type { BranchHistory } from "../review-contract.js";
import type { commands } from "./revision.js";

type Git = ReturnType<typeof commands>["git"];

// Git resolves an empty tree without materializing an object in the user's repository.
export function emptyTree(length: number) {
	return createHash(length === 64 ? "sha256" : "sha1")
		.update("tree 0\0")
		.digest("hex");
}

async function comparisonBase(git: Git, head: string) {
	const defaults = [
		"remotes/origin/HEAD",
		"remotes/origin/main",
		"remotes/origin/master",
		"heads/main",
		"heads/master",
	];
	const refs = await git(
		"for-each-ref",
		"--format=%(refname) %(objectname) %(symref) %(HEAD)",
		...defaults.map((name) => `refs/${name}`),
	);
	const byName = new Map(
		refs
			.trim()
			.split("\n")
			.map((row) => {
				const [ref, commit, linked, current] = row.split(" ");
				return [ref, { commit, linked, current }] as const;
			}),
	);
	for (const name of defaults) {
		const entry = byName.get(`refs/${name}`);
		if (!entry?.commit || entry.current === "*") continue;
		const label = (entry.linked || name).replace(/^(?:refs\/)?(?:remotes|heads)\//, "");
		if (entry.commit === head) return { name: label, hash: head };
		// A...B excludes each merge base. Only a unique base gives the branch shortcut a single meaning.
		const range = await git("--no-replace-objects", "rev-parse", "--revs-only", `${entry.commit}...${head}`);
		const bases = range
			.trimEnd()
			.split("\n")
			.filter((line) => line.startsWith("^"));
		if (bases.length === 1 && bases[0]) return { name: label, hash: bases[0].slice(1) };
	}
	return undefined;
}

async function loadCommits(git: Git, head: string, limit: number, stop?: string) {
	const log = await git(
		"--no-replace-objects",
		"log",
		"--no-show-signature",
		"--no-notes",
		"--format=%H%x00%P%x00%s",
		`--max-count=${limit}`,
		head,
		...(stop ? ["--not", stop] : []),
		"--",
	);
	const rows = log.trimEnd().split("\n").filter(Boolean);
	return rows.map((row) => {
		const [hash, parents, subject] = row.split("\0");
		if (hash?.length !== head.length || parents === undefined || subject === undefined)
			throw new HttpError(409, "Could not read the commit list.");
		return { hash, parent: parents.split(" ")[0] || emptyTree(hash.length), subject };
	});
}
export async function recentCommits(git: Git, head: string) {
	return (await loadCommits(git, head, 20)).map(({ hash, subject }) => ({ hash, subject }));
}
export async function branchHistory(git: Git, head: string, all: boolean): Promise<BranchHistory> {
	const target = all ? undefined : await comparisonBase(git, head);
	const limit = 256;
	const rows = await loadCommits(git, head, limit + 1, target?.hash);
	const commits = rows.slice(0, limit);
	return {
		branch: target?.name ?? null,
		base: target?.hash ?? commits.at(-1)?.parent ?? head,
		commits,
		more: rows.length > limit,
	};
}
