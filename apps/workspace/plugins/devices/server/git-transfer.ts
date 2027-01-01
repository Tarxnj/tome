import { systemErrorCode } from "../../../src/system-error.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm, stat, lstat, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Type, type Static } from "typebox";
import { HttpError } from "@tome/kit/http";

const limit = 10 * 1024 * 1024;
const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
	(
		await exec(
			"git",
			["-c", "core.hooksPath=/dev/null", "-c", "pack.threads=1", "-c", "core.fsmonitor=false", ...args],
			{
				cwd,
				encoding: "buffer",
				timeout: 20000,
				maxBuffer: limit,
				env: {
					...process.env,
					GIT_TERMINAL_PROMPT: "0",
					GIT_NO_LAZY_FETCH: "1",
					GIT_CONFIG_NOSYSTEM: "1",
					GIT_CONFIG_GLOBAL: "/dev/null",
				},
			},
		)
	).stdout;
const data = Type.String({ maxLength: 14 * 1024 * 1024 });
export const GitSnapshot = Type.Object({
	head: Type.String({ pattern: "^[0-9a-f]{40}$" }),
	branch: Type.String({ minLength: 1, maxLength: 255 }),
	bundle: data,
	index: data,
	edits: data,
	files: Type.Array(
		Type.Object({ path: Type.String({ minLength: 1, maxLength: 4096 }), data, executable: Type.Boolean() }),
		{ maxItems: 512 },
	),
});
type GitTransferSnapshot = Static<typeof GitSnapshot>;
function fail(
	message = "Use a local Git project on a branch with a commit, regular files only, up to 512 untracked files and a 10 MiB transfer.",
): never {
	throw new HttpError(409, message);
}
function filePath(root: string, path: string) {
	if (
		path.split("/").some((p) => !p || p === ".." || p === "." || p.toLowerCase() === ".git") ||
		path.includes("\\") ||
		path.includes(":") ||
		path.includes("\uFFFD")
	)
		fail();
	return join(root, path);
}
async function checkIndex(cwd: string) {
	const entries = String(await git(cwd, "ls-files", "--stage", "-v", "-z"));
	for (const entry of entries.split("\0")) {
		if (!entry) continue;
		if (/^[a-zS] /.test(entry))
			fail("Check hidden files and clear assume-unchanged or skip-worktree before moving this project.");
		if (!/^H 100(?:644|755) [a-f0-9]{40} 0\t/.test(entry)) fail();
	}
}
function readPatch(output: Buffer) {
	if (!output.length) return { paths: [], patch: output };
	// Git separates NUL-terminated stats and the exact patch they describe with a second NUL.
	const end = output.indexOf("\0\0");
	if (end < 0) fail();
	const paths = output
		.toString("utf8", 0, end)
		.split("\0")
		.map((row) => row.replace(/^[^\t]+\t[^\t]+\t/, ""));
	return { paths, patch: output.subarray(end + 2) };
}

export async function captureGit(folder: string) {
	const cwd = await realpath(folder);
	const tmp = await mkdtemp(join(tmpdir(), "tome-project-"));
	try {
		const top = String(await git(cwd, "rev-parse", "--show-toplevel")).trimEnd();
		if ((await realpath(top)) !== cwd) fail();
		const branch = String(await git(cwd, "branch", "--show-current")).trimEnd();
		const head = String(await git(cwd, "rev-parse", "--verify", "HEAD")).trim();
		if (!branch || head.length !== 40) fail();
		if (String(await git(cwd, "rev-parse", "--is-shallow-repository")).trim() !== "false")
			fail("Use a complete Git checkout. A shallow clone cannot transfer the full branch history.");
		if (/(?:^|\0)(120000|160000) /.test(String(await git(cwd, "ls-tree", "-r", "-z", head))))
			fail("The current commit contains a symbolic link or submodule. Use a commit with regular files only.");
		await checkIndex(cwd);
		const names = String(await git(cwd, "ls-files", "--others", "--exclude-standard", "-z"))
			.split("\0")
			.filter(Boolean);
		if (names.length > 512) fail();
		const pack = join(tmp, "project.bundle");
		await git(cwd, "bundle", "create", pack, "HEAD");
		let size = (await stat(pack)).size;
		if (size > limit) fail();
		const diff = [
			"diff",
			"--numstat",
			"-z",
			"--patch",
			"--unified=3",
			"--binary",
			"--no-ext-diff",
			"--no-textconv",
			"--no-renames",
			"--no-color",
			"--src-prefix=a/",
			"--dst-prefix=b/",
		];
		const { paths: staged, patch: index } = readPatch(await git(cwd, ...diff, "--cached", "HEAD"));
		const { paths: unstaged, patch: edits } = readPatch(await git(cwd, ...diff));
		size += index.length + edits.length;
		if (size > limit) fail();
		if (/^new (?:file )?mode (?:120000|160000)$/m.test(String(edits))) fail();
		const files: GitTransferSnapshot["files"] = [];
		for (const path of names) {
			const file = filePath(cwd, path),
				info = await lstat(file);
			size += info.size;
			if (!info.isFile() || size > limit || (await realpath(file)) !== resolve(file)) fail();
			files.push({ path, data: (await readFile(file)).toString("base64"), executable: !!(info.mode & 0o111) });
		}
		const project: GitTransferSnapshot = {
			head,
			branch,
			bundle: await readFile(pack, "base64"),
			index: index.toString("base64"),
			edits: edits.toString("base64"),
			files,
		};
		return { project, staged, unstaged };
	} catch (error) {
		if (error instanceof HttpError) throw error;
		return fail();
	} finally {
		await rm(tmp, { recursive: true, force: true });
	}
}

export async function restoreGit(cwd: string, s: GitTransferSnapshot) {
	const tmp = await mkdtemp(join(tmpdir(), "tome-restore-"));
	try {
		await git(tmp, "check-ref-format", "--branch", s.branch);
		if (s.branch.startsWith("-") || s.branch.includes("@{")) fail();
		await mkdir(cwd, { mode: 0o700 });
		try {
			const pack = join(tmp, "project.bundle");
			await writeFile(pack, s.bundle, "base64");
			await git(cwd, "init", "-q", "--template=", "-b", s.branch);
			await git(cwd, "-c", "fetch.fsckObjects=true", "fetch", "--no-tags", pack, "HEAD");
			if (String(await git(cwd, "rev-parse", "FETCH_HEAD")).trim() !== s.head) fail();
			await git(cwd, "read-tree", s.head);
			await checkIndex(cwd);
			await git(cwd, "reset", "--hard", s.head);
			for (const [value, flags] of [
				[s.index, ["--index"]],
				[s.edits, ["--intent-to-add"]],
			] as const) {
				if (!value) continue;
				if (/^new (?:file )?mode (?:120000|160000)$/m.test(Buffer.from(value, "base64").toString())) fail();
				const patch = join(tmp, "changes");
				await writeFile(patch, value, "base64");
				await git(cwd, "apply", "--whitespace=nowarn", ...flags, patch);
			}
			await checkIndex(cwd);
			for (const file of s.files) {
				const path = filePath(cwd, file.path);
				let parent = cwd;
				for (const folder of file.path.split("/").slice(0, -1)) {
					parent = join(parent, folder);
					try {
						await mkdir(parent);
					} catch (error) {
						if (systemErrorCode(error) !== "EEXIST") throw error;
					}
					if (!(await lstat(parent)).isDirectory()) fail();
				}
				await writeFile(path, file.data, { flag: "wx", encoding: "base64", mode: file.executable ? 0o700 : 0o600 });
			}
		} catch (error) {
			await rm(cwd, { recursive: true, force: true });
			throw error;
		}
	} finally {
		await rm(tmp, { recursive: true, force: true });
	}
}
