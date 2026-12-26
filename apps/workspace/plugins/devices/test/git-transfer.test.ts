import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdir, mkdtemp, writeFile, rm, readFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { captureGit, restoreGit } from "../server/git-transfer.js";

it("recreates the branch, history, index and local edits independently without ignored files", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-git-"));
	const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
	const dir = join(root, "source"),
		target = join(root, "receiver");
	try {
		git(root, "init", "-q", "-b", "topic/local", "source");
		await expect(captureGit(dir)).rejects.toThrow();
		await writeFile(join(dir, ".gitignore"), "token\n");
		await writeFile(join(dir, "report"), "1");
		git(dir, "add", ".");
		git(dir, "-c", "user.name=Local", "-c", "user.email=user@example.invalid", "commit", "-qm", "draft");
		await writeFile(join(dir, "report"), "2");
		git(dir, "add", "report");
		await writeFile(join(dir, "report"), "3");
		await writeFile(join(dir, "notes"), Buffer.from([0, 1, 2]));
		await writeFile(join(dir, "token"), "private");
		await mkdir(join(dir, "drafts", "next"), { recursive: true });
		await writeFile(join(dir, "drafts", "next", "one"), "alpha");
		await writeFile(join(dir, "drafts", "next", "two"), "beta");
		git(dir, "tag", "topic/local");
		git(dir, "config", "diff.noprefix", "true");
		git(dir, "config", "color.ui", "always");
		const snapshot = await captureGit(dir);
		expect(await captureGit(dir)).toEqual(snapshot);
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
		expect(await readFile(join(target, "report"), "utf8")).toBe("3");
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
