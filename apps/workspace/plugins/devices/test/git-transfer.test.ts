import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdir, mkdtemp, writeFile, rm, readFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { captureGit, restoreGit } from "../server/git-transfer.js";

it.each(["shallow", "removed link"])("refuses an unrestorable %s history before review", async (state) => {
	const root = await mkdtemp(join(tmpdir(), "tome-history-"));
	const dir = join(root, "source");
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=Local", "-c", "user.email=user@example.invalid", ...args], {
			cwd: dir,
			encoding: "utf8",
		});
	try {
		await mkdir(dir);
		git("init", "-q", "-b", "main");
		git("commit", "--allow-empty", "-qm", "first");
		if (state === "shallow") {
			git("commit", "--allow-empty", "-qm", "second");
			const clone = join(root, "clone");
			git("clone", "-q", "--no-local", "--depth=1", dir, clone);
			await expect(captureGit(clone)).rejects.toMatchObject({ status: 409 });
		} else {
			await writeFile(join(dir, "target"), "notes");
			git("add", "target");
			git("update-index", "--add", "--cacheinfo", "120000", git("rev-parse", ":target").trim(), "link");
			git("commit", "-qm", "tracked link");
			git("rm", "--cached", "link");
			await expect(captureGit(dir)).rejects.toMatchObject({ status: 409 });
		}
	} finally {
		await rm(root, { force: true, recursive: true });
	}
});

it("recreates the branch, history, index and local edits independently without ignored files", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-git-"));
	const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
	const dir = join(root, "source"),
		target = join(root, "receiver");
	try {
		git(root, "init", "-q", "-b", "topic/local", "source");
		await expect(captureGit(dir)).rejects.toThrow();
		await writeFile(join(dir, ".gitignore"), "token\n");
		await writeFile(join(dir, "report"), "start\n1\nend\n");
		git(dir, "add", ".");
		git(dir, "-c", "user.name=Local", "-c", "user.email=user@example.invalid", "commit", "-qm", "draft");
		await writeFile(join(dir, "report"), "start\n2\nend\n");
		git(dir, "add", "report");
		await writeFile(join(dir, "report"), "start\n3\nend\n");
		await writeFile(join(dir, "appendix"), "first draft\n");
		git(dir, "add", "--intent-to-add", "appendix");
		await writeFile(join(dir, "notes"), Buffer.from([0, 1, 2]));
		await writeFile(join(dir, "token"), "private");
		await mkdir(join(dir, "drafts", "next"), { recursive: true });
		await writeFile(join(dir, "drafts", "next", "one"), "alpha");
		await writeFile(join(dir, "drafts", "next", "two"), "beta");
		git(dir, "tag", "topic/local");
		git(dir, "config", "diff.noprefix", "true");
		git(dir, "config", "diff.context", "0");
		git(dir, "config", "color.ui", "always");
		const capture = await captureGit(dir);
		expect(capture.staged).toEqual(["report"]);
		expect(capture.unstaged).toEqual(["appendix", "report"]);
		expect(await captureGit(dir)).toEqual(capture);
		const snapshot = capture.project;
		await restoreGit(target, snapshot);
		for (const args of [
			["rev-parse", "HEAD"],
			["branch", "--show-current"],
			["status", "--porcelain"],
			["show", ":report"],
			["remote"],
		])
			expect(git(target, ...args)).toEqual(git(dir, ...args));
		expect(await readFile(join(target, "drafts", "next", "two"), "utf8")).toBe("beta");
		expect(await readFile(join(target, "report"), "utf8")).toBe("start\n3\nend\n");
		expect(await readFile(join(target, "appendix"), "utf8")).toBe("first draft\n");
		expect(await readFile(join(target, "notes"))).toEqual(Buffer.from([0, 1, 2]));
		await expect(readFile(join(target, "token"))).rejects.toThrow();
		await expect(restoreGit(target, snapshot)).rejects.toThrow();
		await expect(restoreGit(join(root, "bad"), { ...snapshot, branch: "--invalid" })).rejects.toThrow();
		await expect(
			restoreGit(join(root, "escape"), {
				...snapshot,
				files: [{ path: "../bad.txt", data: "", executable: false }],
			}),
		).rejects.toThrow();
		await expect(readFile(join(root, "bad.txt"))).rejects.toThrow();
		await rm(join(dir, "report"));
		await symlink("notes", join(dir, "report"));
		await expect(captureGit(dir)).rejects.toThrow();
		await rm(join(dir, "report"));
		await writeFile(join(dir, "report"), "3");
		await symlink("report", join(dir, "alias"));
		await expect(captureGit(dir)).rejects.toThrow();
	} finally {
		await rm(root, { force: true, recursive: true });
	}
});
