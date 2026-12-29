import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { lstat, open, readlink, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { Repository } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { scrubbedChildEnv } from "../../../src/security.js";
import { HttpError } from "@tome/kit/http";

async function digest(root: string, name: string) {
	const path = join(root, name);
	if ((await realpath(dirname(path))) !== dirname(path)) throw new HttpError(409, "File moved. Refresh the project.");
	const info = await lstat(path);
	if (info.isSymbolicLink()) return ["link", await readlink(path)];
	if (!info.isFile()) throw new HttpError(409, "Review nested repositories and special files separately.");
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const hash = createHash("sha256");
		for await (const bytes of file.createReadStream({ autoClose: false })) hash.update(bytes);
		return ["file", info.mode, hash.digest("hex")];
	} finally {
		await file.close();
	}
}
const run = promisify(execFile);
export const patchOptions = [
	"--no-ext-diff",
	"--no-textconv",
	"--no-color",
	"--src-prefix=a/",
	"--dst-prefix=b/",
	"--no-renames",
] as const;
export function commands(cwd: string) {
	async function invoke(args: string[], difference?: "merge" | "newFile") {
		try {
			const { stdout } = await run(
				"git",
				["--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false", ...args],
				{
					cwd,
					env: scrubbedChildEnv({ GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" }),
					timeout: 15000,
					maxBuffer: 2 * 1024 * 1024,
				},
			);
			return stdout;
		} catch (error) {
			if (
				difference &&
				error instanceof Error &&
				"code" in error &&
				error.code === 1 &&
				"stdout" in error &&
				typeof error.stdout === "string"
			) {
				if (difference === "newFile" && error.stdout.startsWith("diff --git ")) return error.stdout;
				if (difference === "merge" && /^[0-9a-f]{40,64}\n/.test(error.stdout)) return "";
			}
			const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
			throw new HttpError(
				missing ? 503 : 409,
				missing
					? "Git is unavailable."
					: "Git could not complete this operation. Check the repository in Terminal.",
			);
		}
	}
	const git = (...args: string[]) => invoke(args);
	const ignored = () =>
		git("ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "--no-empty-directory", "-z");
	const mergeTree = async (parent: string, child: string) =>
		(await invoke(["merge-tree", "--write-tree", "--no-messages", parent, child], "merge")).trim();
	function patch(file: Repository["files"][number], staged: boolean) {
		// An untracked file has no index entry. A successful no-index diff exits 1 when the files differ.
		if (!staged && file.worktree === "?") {
			const path = file.path === "-" ? "./-" : file.path;
			return invoke(["diff", "--no-index", ...patchOptions, "--", "/dev/null", path], "newFile");
		}
		return git(
			"--no-replace-objects",
			"diff",
			...patchOptions,
			...(file.conflict
				? ["HEAD"]
				: [...(staged ? ["--cached"] : []), `--diff-filter=${staged ? file.index : file.worktree}`]),
			"--",
			file.path,
		);
	}
	async function head() {
		try {
			return (await git("rev-parse", "--verify", "--quiet", "HEAD")).trim();
		} catch (error) {
			const state = await git("status", "--porcelain=v2", "--branch", "-uno");
			if (state.startsWith("# branch.oid (initial)")) return;
			throw error;
		}
	}
	async function status(): Promise<Repository> {
		const location = await git("rev-parse", "--show-prefix", "--absolute-git-dir");
		if (!location.startsWith("\n")) throw new HttpError(409, "Open the repository root as a project.");
		const [raw, index] = await Promise.all([
			git("status", "--porcelain=v2", "-z", "--branch", "--no-renames", "--untracked-files=all"),
			git("diff", "--cached", "--raw", "--no-abbrev", "--no-ext-diff", "--no-textconv", "-z"),
		]);
		const hash = createHash("sha256").update(raw).update(index);
		const repo: Repository = { branch: "", head: "", files: [], snapshot: "" };
		const gitDir = location.slice(1, -1);
		if (existsSync(join(gitDir, "MERGE_HEAD"))) {
			repo.merging = true;
			hash.update(JSON.stringify(await digest(gitDir, "MERGE_HEAD")));
		}
		for (const line of raw.split("\0")) {
			if (line.startsWith("# branch.head ")) repo.branch = line.slice(14);
			if (line.startsWith("# branch.oid ")) repo.head = line.slice(13);
			if (line.startsWith("# branch.upstream ")) repo.upstream = line.slice(18);
			if (line.startsWith("? ")) repo.files.push({ path: line.slice(2), index: ".", worktree: "?" });
			if (line.startsWith("1 ")) {
				repo.files.push({
					path: line.split(" ").slice(8).join(" "),
					index: line.charAt(2),
					worktree: line.charAt(3),
				});
			}
			if (line.startsWith("u ")) {
				const fields = line.split(" ");
				repo.files.push({
					path: fields.slice(10).join(" "),
					index: ".",
					worktree: fields[6] === "000000" ? "D" : "U",
					conflict: line.slice(2, 4),
				});
			}
		}
		const dirty = repo.files.filter((f) => f.worktree !== "." && f.worktree !== "D");
		if (dirty.length) {
			const root = await realpath(cwd);
			for (let i = 0; i < dirty.length; i += 8) {
				const digests = await Promise.all(dirty.slice(i, i + 8).map((f) => digest(root, f.path)));
				hash.update(JSON.stringify(digests));
			}
		}
		repo.snapshot = hash.digest("hex");
		return repo;
	}
	async function diff(path: string, staged: boolean, snapshot: string | null) {
		const repo = await status();
		if (snapshot !== null && repo.snapshot !== snapshot)
			throw new HttpError(409, "Revision changed. Refresh the file list.");
		const file = repo.files.find((file) => file.path === path && (staged ? file.index : file.worktree) !== ".");
		if (!file) throw new HttpError(404, "Change no longer available.");
		const result = await patch(file, staged);
		if (snapshot !== null && (await status()).snapshot !== snapshot)
			throw new HttpError(409, "Revision changed. Refresh the file list.");
		return result;
	}
	return { git, head, status, mergeTree, diff, ignored };
}

export async function withVerification(db: TomeDb, folder: string, repo: Repository) {
	const row = await db.sqlite.get<{
		reviewed: string | null;
		label: string | null;
		revision: string | null;
		checked: string | null;
		exit_code: number | null;
	}>("SELECT * FROM tome_app_verification WHERE folder=?", folder);
	repo.reviewed = row?.reviewed === repo.snapshot;
	if (row?.label && row.checked)
		repo.check = {
			label: row.label,
			at: row.checked,
			exitCode: row.exit_code,
			stale: row.revision !== repo.snapshot,
		};
	return repo;
}

export async function startCheck(db: TomeDb, folder: string, label: string) {
	if (!existsSync(join(folder, ".git"))) return;
	const { status } = commands(folder);
	const before = (await status()).snapshot;
	const id = randomUUID();
	await db.sqlite.run(
		`INSERT INTO tome_app_verification(folder,check_id) VALUES(?,?) ON CONFLICT(folder) DO UPDATE SET check_id=excluded.check_id,revision=NULL`,
		folder,
		id,
	);
	return async (exit: number | null) => {
		const after = await status().catch(() => undefined);
		const revision = after?.snapshot === before ? before : null;
		await db.sqlite.run(
			"UPDATE tome_app_verification SET label=?,revision=?,exit_code=?,checked=? WHERE folder=? AND check_id=?",
			label,
			revision,
			exit,
			new Date().toISOString(),
			folder,
			id,
		);
	};
}
