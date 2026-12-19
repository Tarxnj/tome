import { expectPresent } from "../../../../../test/expect-present.ts";
import { execFileSync } from "node:child_process";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { it, expect, onTestFinished } from "vitest";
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
