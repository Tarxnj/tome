import { changeDuringGit } from "./change-during-git.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, expect, onTestFinished, vi } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import type { Repository } from "@tome/shared";

async function project() {
	const { host, request, dispose } = await createTestHost();
	onTestFinished(dispose);
	const base = await host.db.createProject({
		name: "Sample",
		projectMachine: "",
		enabledTools: ["read", "write", "bash"],
	});
	const root = base.workspaceDir;
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const url = `/api/projects/${base.id}/git`;
	const status = async (): Promise<Repository> => (await request(url)).json();
	const act = async (action: object) =>
		request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ snapshot: (await status()).snapshot, ...action }),
		});
	function initialize() {
		git("init", "-b", "main");
		git("config", "core.autocrlf", "false");
		git("config", "user.name", "Test");
		git("config", "user.email", "local@example.invalid");
		git("commit", "--allow-empty", "-m", "Start");
	}
	return { host, base, root, git, request, status, act, url, initialize };
}

it("shows new text and binary files before staging without modifying the index", async () => {
	const { request, url, initialize, root, status, git } = await project();
	initialize();
	const text = "-notes Montréal.md";
	await writeFile(join(root, "-"), "A file, not stdin\n");
	await writeFile(join(root, text), "First line\nSecond line\n");
	await writeFile(join(root, "sample.bin"), Uint8Array.of(0, 255, 22));
	const { snapshot } = await status();
	const patch = async (path: string) => {
		const response = await request(`${url}?file=${encodeURIComponent(path)}&snapshot=${snapshot}`);
		expect(response.status).toBe(200);
		return (await response.json()).patch;
	};
	expect(await patch(text)).toContain("+First line\n+Second line");
	expect(await patch("-")).toContain("+A file, not stdin");
	expect(await patch("sample.bin")).toMatch(/Binary files .* differ/);
	expect(git("diff", "--cached", "--name-only")).toBe("");
	expect((await status()).snapshot).toBe(snapshot);
	await writeFile(join(root, text), "Different text\n");
	expect((await request(`${url}?file=${encodeURIComponent(text)}&snapshot=${snapshot}`)).status).toBe(409);
});

it("stages a named file, checks the diff, prevents stale commits and isolates new work", async () => {
	const { request, url, initialize, act, root, status, git, host } = await project();
	expect((await request(url)).status).toBe(200);
	expect(await status()).toBeNull();
	initialize();
	const path = "chapter one.txt";
	await writeFile(join(root, path), "Old\n");
	await writeFile(join(root, "later"), "Other\n");
	expect(await status()).toMatchObject({ branch: "main", files: [{ path }, { path: "later" }] });
	expect((await act({ kind: "stage", path: "../not-in-project" })).status).toBe(409);
	expect((await act({ kind: "stage", path })).status).toBe(200);
	const snapshot = (await status()).snapshot;
	expect((await (await request(`${url}?file=${encodeURIComponent(path)}&staged=1`)).json()).patch).toContain("+Old");
	expect((await act({ kind: "unstage", path })).status).toBe(200);
	expect((await act({ kind: "commit", message: "Stale", snapshot })).status).toBe(409);
	await act({ kind: "stage", path });
	expect((await act({ kind: "commit", message: "Local edit" })).status).toBe(200);
	expect(git("log", "-1", "--format=%s")).toBe("Local edit");
	const log = await (await request(`${url}?history=1`)).json();
	expect(log.map((entry: { subject: string }) => entry.subject)).toEqual(["Local edit", "Start"]);
	const revision = await (await request(`${url}?commit=${log[0].hash}`)).json();
	expect(revision.patch).toContain("+Old");
	expect((await request(`${url}?commit=HEAD`)).status).toBe(404);
	expect(git("status", "--porcelain")).toBe("?? later");
	expect((await act({ kind: "worktree", branch: "-b" })).status).toBe(400);
	const result = await act({ kind: "worktree", branch: "feature/test" });
	expect(result.status).toBe(201);
	const derived = await host.db.getAgent((await result.json()).id);
	expect(await readFile(join(expectPresent(derived).workspaceDir, path), "utf8")).toBe("Old\n");
	expect(derived?.defaults?.model).toBe(true);
	expect(git("branch", "--show-current")).toBe("main");
	expect((await act({ kind: "worktree", branch: "feature/test" })).status).toBe(409);
}, 20000);
it("limits repository actions to authorized local projects", async () => {
	const { host, request, url } = await project();
	expect((await fetch(host.url + url)).status).toBe(401);
	expect((await request("/api/projects/agent-tome/git")).status).toBe(404);
});

it("invalidates a review even if only the content of an already dirty file changes", async () => {
	const { initialize, root, act, status, git, request, url } = await project();
	initialize();
	const path = "budget.txt";
	await writeFile(join(root, path), "one");
	const first = (await status()).snapshot;
	await writeFile(join(root, path), "two");
	expect((await status()).snapshot).not.toBe(first);
	expect((await act({ kind: "stage", path, snapshot: first })).status).toBe(409);
	git("add", path);
	git("commit", "-m", "report");
	await writeFile(join(root, path), "six");
	expect((await act({ kind: "review" })).status).toBe(200);
	const reviewed = await status();
	expect(reviewed.reviewed).toBe(true);
	await writeFile(join(root, path), "ten");
	expect((await status()).reviewed).toBe(false);
	expect((await request(`${url}?file=budget.txt&snapshot=${reviewed.snapshot}`)).status).toBe(409);
	expect((await request(`${url}?file=missing`)).status).toBe(404);
	expect((await act({ kind: "review", snapshot: reviewed.snapshot })).status).toBe(409);
});

it("opens an empty history and requires a commit for a worktree", async () => {
	const { git, request, url, act } = await project();
	git("init", "-b", "main");
	expect(await (await request(`${url}?history=1`)).json()).toEqual([]);
	expect((await act({ kind: "worktree", branch: "draft" })).status).toBe(409);
});
it("keeps committed history available when a new nested project cannot be fingerprinted", async () => {
	const { root, initialize, git, request, url, status, act } = await project();
	initialize();
	expect((await act({ kind: "commit", message: "empty" })).status).toBe(409);
	git("branch", "upstream");
	git("branch", "--set-upstream-to=upstream");
	expect((await status()).upstream).toBe("upstream");
	git("init", "-q", join(root, "other"));
	expect((await request(url)).status).toBe(409);
	const history = await request(`${url}?history=1`);
	expect(history.status).toBe(200);
	expect(await history.json()).toMatchObject([{ subject: "Start" }]);
});

it("removes the new branch and checkout if saving the linked project fails", async () => {
	const { host, git, act, initialize } = await project();
	initialize();
	const before = git("worktree", "list", "--porcelain");
	const save = vi.spyOn(host.db, "createProject").mockRejectedValueOnce(new Error("unavailable"));
	try {
		expect((await act({ kind: "worktree", branch: "new-project" })).status).toBe(500);
	} finally {
		save.mockRestore();
	}
	expect(git("branch", "--list", "new-project")).toBe("");
	expect(git("worktree", "list", "--porcelain")).toBe(before);
	expect((await act({ kind: "worktree", branch: "new-project" })).status).toBe(201);
});
it("leaves an edit made during the active-work check unstaged", async () => {
	const { host, git, root, act, initialize } = await project();
	initialize();
	const path = join(root, "note");
	await writeFile(path, "reviewed");
	const check = vi.spyOn(host.runtime, "listChannels").mockImplementationOnce(async () => {
		await writeFile(path, "changed");
		return [];
	});
	try {
		expect((await act({ kind: "stage", path: "note" })).status).toBe(409);
		expect(git("diff", "--cached", "--name-only")).toBe("");
		expect(await readFile(path, "utf8")).toBe("changed");
	} finally {
		check.mockRestore();
	}
});

it("does not stage edits while a project chat is waiting for approval", async () => {
	const { host, base, git, root, act, initialize } = await project();
	initialize();
	const chat = await host.runtime.createChannel({ agentId: base.id });
	const busy = vi.spyOn(host.runtime, "listChannels").mockResolvedValue([{ ...chat, waitingApproval: true }]);
	try {
		await writeFile(join(root, "note"), "pending");
		expect((await act({ kind: "stage", path: "note" })).status).toBe(409);
		expect(git("diff", "--cached", "--name-only")).toBe("");
	} finally {
		busy.mockRestore();
	}
});

it.skipIf(process.platform === "win32")(
	"reports a failed history lookup instead of showing an empty repository",
	async () => {
		const { initialize, root, request, url } = await project();
		initialize();
		await writeFile(
			join(root, "git"),
			`#!${process.execPath}
const {spawnSync}=require("node:child_process");
const args=process.argv.slice(2);
if(args.includes("--verify")) process.exit(1);
const result=spawnSync("git",args,{stdio:"inherit",env:{...process.env,PATH:${JSON.stringify(process.env.PATH)}}});
process.exit(result.status??1);
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", root);
		try {
			expect((await request(`${url}?history=1`)).status).toBe(409);
		} finally {
			vi.unstubAllEnvs();
		}
	},
);

it.each([true, false])(
	"only stages the selected path when a file becomes a folder or vice versa (file first: %s)",
	async (fileFirst) => {
		const { root, initialize, git, act } = await project();
		initialize();
		const file = "draft";
		const child = "draft/local.txt";
		const [before, after] = fileFirst ? [file, child] : [child, file];
		if (!fileFirst) await mkdir(join(root, file));
		await writeFile(join(root, before), "base");
		git("add", before);
		git("commit", "-m", "Start draft");
		await rm(join(root, file), { recursive: true });
		if (fileFirst) await mkdir(join(root, file));
		await writeFile(join(root, after), "private");
		expect((await act({ kind: "stage", path: after })).status).toBe(409);
		expect(git("diff", "--cached", "--name-only")).toBe("");
		expect((await act({ kind: "stage", path: before })).status).toBe(200);
		expect(git("diff", "--cached", "--name-status")).toBe(`D\t${before}`);
		expect((await act({ kind: "stage", path: after })).status).toBe(200);
		expect(git("show", `:${after}`)).toBe("private");
		expect((await act({ kind: "unstage", path: before })).status).toBe(409);
		expect(git("show", `:${after}`)).toBe("private");
		expect((await act({ kind: "unstage", path: after })).status).toBe(200);
		expect(git("diff", "--cached", "--name-status")).toBe(`D\t${before}`);
		expect((await act({ kind: "unstage", path: before })).status).toBe(200);
		expect(git("diff", "--cached", "--name-only")).toBe("");
		expect(await readFile(join(root, after), "utf8")).toBe("private");
	},
);

it.each(["ignored file", "untracked file", "unreadable index", "saved project"])(
	"preserves the %s if the new worktree project reports a failure",
	async (state) => {
		const { host, initialize, git, act, root } = await project();
		initialize();
		if (state === "ignored file") await writeFile(join(root, ".git", "info", "exclude"), "local.txt\n");
		if (state === "untracked file") git("config", "status.showUntrackedFiles", "no");
		const create = host.db.createProject.bind(host.db);
		let folder = "";
		const save = vi.spyOn(host.db, "createProject").mockImplementationOnce(async (input) => {
			folder = expectPresent(input.workspaceDir);
			if (state !== "saved project") await writeFile(join(folder, "local.txt"), "local settings");
			else await create(input);
			if (state === "unreadable index") {
				const index = git("-C", folder, "rev-parse", "--path-format=absolute", "--git-path", "index");
				await writeFile(index, "incomplete");
			}
			throw new Error("Project lookup failed.");
		});
		try {
			const response = await act({ kind: "worktree", branch: "keep" });
			expect(response.status).toBe(409);
			expect((await response.json()).error).toMatch(/worktree kept/i);
		} finally {
			save.mockRestore();
		}
		expect(git("branch", "--list", "keep")).toContain("keep");
		expect(git("-C", folder, "branch", "--show-current")).toBe("keep");
		if (state !== "saved project") expect(await readFile(join(folder, "local.txt"), "utf8")).toBe("local settings");
		else expect((await host.db.listAgents()).find((p) => p.workspaceDir === folder)?.name).toBe("keep");
	},
);

async function conflict(kind: "both" | "deleted") {
	const fixture = await project();
	const { initialize, git, root } = fixture;
	initialize();
	const file = join(root, "note");
	await writeFile(file, "original\n");
	git("add", "note");
	git("commit", "-m", "Original");
	git("switch", "-q", "-c", "draft");
	if (kind === "deleted") git("rm", "note");
	else await writeFile(file, "proposal\n");
	git("commit", "-am", "Proposal");
	const incoming = git("rev-parse", "HEAD");
	git("switch", "-q", "main");
	await writeFile(file, "local\n");
	git("commit", "-am", "Local");
	expect(() => git("merge", "draft")).toThrow();
	return { ...fixture, file, incoming };
}

it("keeps a modify/delete conflict tied to the actual worktree bytes and can finish an unchanged merge", async () => {
	const { status, act, git, file, incoming } = await conflict("deleted");
	const first = await status();
	await writeFile(file, "other\n");
	const next = await status();
	expect(next.snapshot).not.toBe(first.snapshot);
	expect(next.files).toEqual([{ path: "note", conflict: "UD", index: ".", worktree: "U" }]);
	expect((await act({ kind: "stage", path: "note", snapshot: first.snapshot })).status).toBe(409);
	expect(git("ls-files", "-u")).not.toBe("");
	await writeFile(file, "local\n");
	expect((await act({ kind: "stage", path: "note" })).status).toBe(200);
	expect(await status()).toMatchObject({ files: [], merging: true });
	expect((await act({ kind: "commit", message: "Keep local version" })).status).toBe(200);
	expect(git("rev-parse", "HEAD^2")).toBe(incoming);
	expect(git("show", "HEAD:note")).toBe("local");
});

it("shows the unresolved patch once and protects conflict markers and index stages until resolution", async () => {
	const { host, base, status, act, git, request, url, file } = await conflict("both");
	const channel = await host.runtime.createChannel({ agentId: base.id });
	const first = await status();
	expect(first.files).toMatchObject([{ path: "note", conflict: "UU" }]);
	const review = await request(`${url}/reviews?channel=${channel.id}&snapshot=${first.snapshot}&file=note`);
	expect(review.status).toBe(200);
	expect((await review.json()).patch).toContain("+<<<<<<< HEAD");
	const index = git("ls-files", "-u");
	for (const action of [
		{ kind: "unstage", path: "note" },
		{ kind: "stage", path: "note" },
		{ kind: "commit", message: "Unfinished" },
	]) {
		expect((await act(action)).status).toBe(409);
		expect(git("ls-files", "-u")).toBe(index);
	}
	await writeFile(file, "local and proposal\n");
	expect((await act({ kind: "stage", path: "note" })).status).toBe(200);
	expect(git("show", ":note")).toBe("local and proposal");
	expect(git("ls-files", "-u")).toBe("");
});

it.skipIf(process.platform === "win32")(
	"leaves conflicted stages intact when a resolution changes during the final check",
	async () => {
		const { act, git, file } = await conflict("both");
		const index = git("ls-files", "--unmerged");
		await writeFile(file, "Reviewed result\n");
		await changeDuringGit("--check", file, "Changed after review\n", async () => {
			const response = await act({ kind: "stage", path: "note" });
			expect(response.status).toBe(409);
			expect((await response.json()).error).toMatch(/Repository changed/);
		});
		expect(git("ls-files", "--unmerged")).toBe(index);
		expect(await readFile(file, "utf8")).toBe("Changed after review\n");
	},
);

it("can stage a deletion chosen to resolve a content conflict", async () => {
	const { status, act, git, file } = await conflict("both");
	await rm(file);
	expect((await status()).files).toMatchObject([{ path: "note", conflict: "UU" }]);
	expect((await act({ kind: "stage", path: "note" })).status).toBe(200);
	expect(git("diff", "--cached", "--name-status")).toBe("D\tnote");
});

it("keeps all pending parents in a multi-branch merge snapshot", async () => {
	const { initialize, git, status, act, root } = await project();
	initialize();
	for (const name of ["front", "back", "alternate"]) {
		git("switch", "-q", "-c", name, "main");
		const path = name === "front" ? "front" : "back";
		await writeFile(join(root, path), path);
		git("add", path);
		git("commit", "-qm", name);
	}
	git("switch", "-q", "main");
	git("commit", "--allow-empty", "-qm", "Parent");
	const local = git("rev-parse", "HEAD");
	git("merge", "--no-commit", "front", "back");
	const first = await status();
	git("merge", "--abort");
	git("merge", "--no-commit", "front", "alternate");
	const second = await status();
	expect(first.files).toEqual(second.files);
	expect(second.snapshot).not.toBe(first.snapshot);
	expect((await act({ kind: "commit", message: "Old merge", snapshot: first.snapshot })).status).toBe(409);
	expect((await act({ kind: "commit", message: "New merge" })).status).toBe(200);
	expect(git("rev-parse", "HEAD^1")).toBe(local);
	expect(git("rev-parse", "HEAD^2")).toBe(git("rev-parse", "front"));
	expect(git("rev-parse", "HEAD^3")).toBe(git("rev-parse", "alternate"));
});
