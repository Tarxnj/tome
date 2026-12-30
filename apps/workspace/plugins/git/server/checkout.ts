import { existsSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { TomeDb } from "../../../src/storage/database.js";
import { commands } from "./revision.js";

export type Checkout = { folder: string; branch: string };
export async function checkout(db: TomeDb, root: string, id: string, required: boolean): Promise<Checkout | undefined> {
	if (!existsSync(join(root, ".git"))) {
		if (required) throw new Error("Isolation requires a local Git project.");
		return;
	}
	const { git, head } = commands(root);
	const commit = await head();
	if (!commit) {
		if (required) throw new Error("Commit the project before requesting isolation.");
		return;
	}
	const folder = join(db.workspacesDir, `tree-${id}`);
	const branch = `tome/${id}`;
	if (!existsSync(folder)) {
		await git("worktree", "add", "-b", branch, "--", folder, commit);
		return { folder, branch };
	}
	await validateCheckout(root, folder, branch);
	return { folder, branch };
}
export async function validateCheckout(root: string, folder: string, branch: string) {
	const { git } = commands(root);
	const other = commands(folder).git;
	const common = async (run: typeof git) =>
		realpath((await run("rev-parse", "--path-format=absolute", "--git-common-dir")).trim());
	if (
		!(await lstat(folder)).isDirectory() ||
		!(await lstat(join(folder, ".git"))).isFile() ||
		(await common(other)) !== (await common(git)) ||
		(await other("branch", "--show-current")).trim() !== branch
	)
		throw new Error("The existing worktree is not the assigned checkout.");
}

export async function checkoutInUse(db: TomeDb, folder: string, exceptChannel = "") {
	return !!(await db.sqlite.get(
		`SELECT 1 FROM tome_app_checkouts WHERE folder=? AND channel<>?
		 UNION ALL SELECT 1 FROM tome_app_agents WHERE workspace_dir=? OR instr(workspace_dir,?)=1 LIMIT 1`,
		folder,
		exceptChannel,
		folder,
		folder + sep,
	));
}

export async function discardRisk(child: ReturnType<typeof commands>) {
	const lock = await child.git("rev-parse", "--path-format=absolute", "--git-path", "locked");
	if (existsSync(lock.trimEnd())) return "This worktree is locked. Review it in Terminal before discarding.";
	const listing = await child
		.git("ls-files", "--cached", "--others", "--directory", "--no-empty-directory", "--sparse", "-v", "-z")
		.catch(() => undefined);
	if (listing === undefined) return "Git could not check the index. Review this worktree in Terminal.";
	if (/(?:^|\0)\? /.test(listing)) return "Move ignored and untracked files out before discarding.";
	if (/(?:^|\0)[Sa-z] /.test(listing))
		return "Save local edits and clear assume-unchanged or skip-worktree flags before discarding.";
	return undefined;
}
