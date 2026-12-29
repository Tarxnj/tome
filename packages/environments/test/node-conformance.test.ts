import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { describe, expect, it } from "vitest";
import { registerEnvConformance } from "../src/conformance/index.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

registerEnvConformance(
	{ describe, expect, it },
	"local filesystem and shell",
	async (use) => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-env-"));
		const env = new NodeExecutionEnv({ cwd });
		try {
			await use(env);
		} finally {
			await env.cleanup();
			await rm(cwd, { recursive: true, force: true, maxRetries: 5 });
		}
	},
	{ createFile: true, listFiles: true, symlinks: process.platform !== "win32" },
);

it("reads work-tree ignore rules with a .git pointer and counts UTF-8 bytes", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-listing-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		await mkdir(join(cwd, ".metadata"));
		await writeFile(join(cwd, ".metadata", "HEAD"), "ref: refs/heads/main\n");
		await writeFile(join(cwd, ".git"), "gitdir: .metadata");
		await writeFile(join(cwd, ".gitignore"), "*.tmp");
		await writeFile(join(cwd, "draft.tmp"), "");
		await writeFile(join(cwd, "é"), "");
		const list = (maxBytes: number, timeoutMs?: number) =>
			env.listFiles(
				".",
				{
					hidden: false,
					...(maxBytes !== undefined && { maxBytes }),
					...(timeoutMs !== undefined && { timeoutMs }),
				},
				BACKGROUND_CONTEXT,
			);
		expect(await list(3)).toMatchObject({ ok: true, value: { entries: [], truncated: true } });
		expect(await list(4)).toMatchObject({
			ok: true,
			value: { entries: [{ kind: "file", path: "é" }], truncated: false },
		});
		expect(await list(4, 0)).toMatchObject({ ok: true, value: { entries: [], truncated: true } });
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

it("ignores an empty .git directory when finding the enclosing work tree", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-listing-"));
	const env = new NodeExecutionEnv({ cwd: root });
	try {
		await mkdir(join(root, "nested", ".git"), { recursive: true });
		await writeFile(join(root, ".gitignore"), "hidden.txt");
		await writeFile(join(root, "nested", "hidden.txt"), "");
		await writeFile(join(root, "nested", "visible.txt"), "");
		const list = () => env.listFiles("nested", {}, BACKGROUND_CONTEXT);
		expect(await list()).toMatchObject({
			ok: true,
			value: { entries: [{ path: "hidden.txt" }, { path: "visible.txt" }] },
		});
		await mkdir(join(root, ".git"));
		await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
		expect(await list()).toMatchObject({ ok: true, value: { entries: [{ path: "visible.txt" }] } });
	} finally {
		await env.cleanup();
		await rm(root, { recursive: true, force: true });
	}
});

it("uses a linked worktree's shared info/exclude below its root", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-linked-"));
	const tree = join(root, "work");
	const env = new NodeExecutionEnv({ cwd: tree });
	try {
		const admin = join(root, "shared", "worktrees", "example");
		await mkdir(admin, { recursive: true });
		await mkdir(join(root, "shared", "info"));
		await mkdir(join(tree, "src"), { recursive: true });
		await writeFile(join(tree, ".git"), "gitdir: ../shared/worktrees/example\n");
		await writeFile(join(admin, "HEAD"), "ref: refs/heads/example\n");
		await writeFile(join(admin, "commondir"), "../..\n");
		await writeFile(join(root, "shared", "info", "exclude"), "/src/local.tmp\n*.log\n");
		await writeFile(join(tree, ".gitignore"), "!kept.log\n");
		for (const file of ["kept.log", "local.tmp", "ignored.log"]) await writeFile(join(tree, "src", file), "");
		expect(await env.listFiles("src", {}, BACKGROUND_CONTEXT)).toMatchObject({
			ok: true,
			value: { entries: [{ path: "kept.log" }] },
		});
		expect(await env.listFiles("src", { gitignore: false }, BACKGROUND_CONTEXT)).toMatchObject({
			ok: true,
			value: { entries: [{ path: "ignored.log" }, { path: "kept.log" }, { path: "local.tmp" }] },
		});
	} finally {
		await env.cleanup();
		await rm(root, { recursive: true, force: true });
	}
});
