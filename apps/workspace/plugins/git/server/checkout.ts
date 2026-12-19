import { existsSync } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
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
