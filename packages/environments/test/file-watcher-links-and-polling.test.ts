import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test } from "vitest";
import { getOrThrow, NodeExecutionEnv, type FileChange } from "../src/index.ts";

test("polling file watcher does not emit a false change when an unchanged file ages past the 5-second hash window", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-watch-hash-window-"));
	const filePath = join(cwd, "stable.txt");
	await writeFile(filePath, "unchanged");
	const almostFiveSecondsAgo = new Date(Date.now() - 4850);
	await utimes(filePath, almostFiveSecondsAgo, almostFiveSecondsAgo);
	const env = new NodeExecutionEnv({ cwd, watch: { mode: "polling", pollIntervalMs: 25 } });
	const changes: FileChange[] = [];
	try {
		const watcher = getOrThrow(await env.watch([{ path: "." }], (change) => changes.push(change), context));
		try {
			await new Promise((resolve) => setTimeout(resolve, 350));
			expect(changes).toEqual([]);
		} finally {
			await watcher.stop(context);
		}
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("native watcher tracks files beneath a symlinked ancestor directory", async () => {
	if (process.platform === "win32") return;
	const cwd = await mkdtemp(join(tmpdir(), "tome-watch-symlink-ancestor-"));
	const env = new NodeExecutionEnv({ cwd, watch: { mode: "native" } });
	try {
		await mkdir(join(cwd, "target/sub"), { recursive: true });
		await writeFile(join(cwd, "target/sub/file.txt"), "before");
		await symlink(join(cwd, "target"), join(cwd, "link"));
		const changes: FileChange[] = [];
		const watcher = getOrThrow(
			await env.watch([{ path: "link/sub/file.txt" }], (change) => changes.push(change), context),
		);
		try {
			await writeFile(join(cwd, "target/sub/file.txt"), "after");
			await expect
				.poll(() => changes.flatMap((c) => (c.kind === "paths" ? c.paths : [])))
				.toContain(join(cwd, "link/sub/file.txt"));
		} finally {
			await watcher.stop(context);
		}
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("native watcher detects dangling symlink referent deletion and recreation", async () => {
	if (process.platform === "win32") return;
	const cwd = await mkdtemp(join(tmpdir(), "tome-watch-symlink-recreate-"));
	const env = new NodeExecutionEnv({ cwd, watch: { mode: "native" } });
	try {
		await mkdir(join(cwd, "data"), { recursive: true });
		await mkdir(join(cwd, "config"), { recursive: true });
		await writeFile(join(cwd, "data/real.md"), "v1");
		await symlink("../data/real.md", join(cwd, "config/AGENTS.md"));

		const linkChanges: FileChange[] = [];
		const linkWatcher = getOrThrow(
			await env.watch([{ path: "config/AGENTS.md" }], (change) => linkChanges.push(change), context),
		);
		try {
			await rm(join(cwd, "data/real.md"));
			await expect
				.poll(() => linkChanges.flatMap((c) => (c.kind === "paths" ? c.paths : [])))
				.toContain(join(cwd, "config/AGENTS.md"));
			linkChanges.length = 0;
			await writeFile(join(cwd, "data/real.md"), "v2");
			await expect
				.poll(() => linkChanges.flatMap((c) => (c.kind === "paths" ? c.paths : [])))
				.toContain(join(cwd, "config/AGENTS.md"));
		} finally {
			await linkWatcher.stop(context);
		}
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});
