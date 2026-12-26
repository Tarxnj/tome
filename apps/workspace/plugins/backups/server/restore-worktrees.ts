import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

export function worktreeLinks(previous: string, target: string) {
	const gitPath = (path: string) => `${path.split(sep).join("/")}\n`;
	const markers = new Set<string>();
	const admins = new Set<string>();
	const old = (path: string) => join(previous, relative(target, path));
	const read = (path: string) => readFileSync(path, "utf8").trimEnd();
	return {
		collect(path: string) {
			if (basename(path) === ".git") markers.add(path);
			if (
				basename(path) === "gitdir" &&
				basename(dirname(dirname(path))) === "worktrees" &&
				basename(dirname(dirname(dirname(path)))) === ".git"
			)
				admins.add(dirname(path));
		},
		verify(rewrite = false) {
			const invalid = new Error("Only complete Git worktrees inside the workspace can be restored.");
			for (const admin of admins) {
				const repo = dirname(dirname(admin));
				const reverse = join(admin, "gitdir");
				const original = resolve(old(admin), read(reverse));
				const marker = join(target, relative(previous, original));
				const link = join(admin, "commondir");
				if (
					!markers.delete(marker) ||
					dirname(dirname(marker)) !== join(target, "workspaces") ||
					!basename(dirname(marker)).startsWith("tree-") ||
					!repo.startsWith(join(target, "workspaces") + sep) ||
					resolve(old(admin), read(link)) !== old(repo)
				)
					throw invalid;
				const forward = read(marker);
				if (!forward.startsWith("gitdir: ") || resolve(dirname(original), forward.slice(8)) !== old(admin))
					throw invalid;
				if (!rewrite) continue;
				// Windows rejects truncating a hidden .git file. Replace only the verified copy.
				unlinkSync(marker);
				writeFileSync(marker, `gitdir: ${gitPath(admin)}`);
				writeFileSync(reverse, gitPath(marker));
				writeFileSync(link, gitPath(relative(admin, repo)));
			}
			if (markers.size) throw invalid;
		},
	};
}
