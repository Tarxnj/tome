import { compareBranches, integrate } from "../server/integration.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { execFileSync } from "node:child_process";
import { chatTerminals, hasNamedTerminals } from "../../execution/server/terminals.js";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { writeFile, readFile, symlink, rm, mkdir } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { fauxAssistantMessage, fauxToolCall, fauxText } from "@tome/ai";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { TomeDb } from "../../../src/storage/database.js";
import { checkout } from "../server/checkout.js";
import { checkLabel, type Repository, type WorktreeReview } from "@tome/shared";
import { commands, startCheck } from "../server/revision.js";

async function setup() {
	const { server, faux, api } = await startServer();
	const project = await server.db.createProject({
		name: "Draft",
		projectMachine: "",
		allowSubagents: true,
		toolPolicy: "auto_approve",
	});
	const root = project.workspaceDir;
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const init = () => git("init", "-b", "main");
	const commit = () =>
		git("-c", "user.name=Local", "-c", "user.email=local@example.invalid", "commit", "--allow-empty", "-m", "Base");
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const url = `/api/projects/${project.id}/git`;
	const status = async () => (await api<Repository>(url)).data;
	return { server, api, faux, project, chat, root, git, init, commit, url, status };
}
it("isolates a background writer, keeps the parent dirty content and reuses its checkout", async () => {
	const { server, api, faux, project, chat, root, git, init, commit, url } = await setup();
	init();
	await writeFile(join(root, "note"), "committed");
	git("add", "note");
	commit();
	await writeFile(join(root, "note"), "local");
	const respond = (context: { messages: readonly { role: string; content?: unknown }[] }) => {
		const leaf = context.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("Leaf task"));
		if (leaf && !context.messages.some((m) => m.role === "toolResult"))
			return fauxAssistantMessage([fauxToolCall("write", { path: "note", content: "draft" }, { id: "draft" })]);
		return fauxAssistantMessage([fauxText(leaf ? "Saved." : "Ready.")]);
	};
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("spawn_subagent", { role: "Writer", task: "Leaf task", wait: false }, { id: "worker" }),
		]),
		respond,
		respond,
		respond,
		respond,
	]);
	await server.runtime.sendMessage(chat.id, { content: "Make a draft." });
	const record = await waitFor(async () =>
		(await server.db.listSubagents(chat.id)).find((r) => r.status === "completed" || r.status === "failed"),
	);
	expect(record.status).toBe("completed");
	expect(record.branch).toBe(`tome/${record.id}`);
	const child = await server.db.getAgent(project.id, record.childChannelId);
	expect(child?.workspaceDir).not.toBe(root);
	expect(await readFile(join(root, "note"), "utf8")).toBe("local");
	expect(await readFile(join(expectPresent(child).workspaceDir, "note"), "utf8")).toBe("draft");
	expect((await checkout(server.db, root, record.id, true))?.folder).toBe(child?.workspaceDir);
	expect((await api<Repository>(`${url}?channel=${record.childChannelId}`)).data.branch).toBe(record.branch);
	expect((await api(`${url}?channel=missing`)).status).toBe(404);
	const fork = await server.runtime.forkChannel(record.childChannelId);
	expect((await server.db.getAgent(project.id, fork.id))?.workspaceDir).toBe(child?.workspaceDir);
	expect((await api<Repository>(url)).data.branch).toBe("main");
	expect(
		(await api<{ discardBlocked: string }>(`${url}?channel=${chat.id}&worktree=${record.id}`)).data.discardBlocked,
	).toMatch(/another conversation/i);
	const reopened = await TomeDb.open(server.db.dataDir);
	try {
		expect((await reopened.getAgent(project.id, fork.id))?.workspaceDir).toBe(child?.workspaceDir);
		expect((await reopened.getAgent(project.id, chat.id))?.workspaceDir).toBe(root);
		await rm(join(expectPresent(child).workspaceDir, ".git"));
		await expect(reopened.getAgent(project.id, record.childChannelId)).rejects.toThrow("worktree is unavailable");
	} finally {
		await reopened.close();
	}
}, 15000);
it("fails a required checkout safely when unavailable, and refuses unrelated paths", async () => {
	const { server, root, init, commit, git } = await setup();
	const run = () => checkout(server.db, root, "sub-test", true);
	await expect(run()).rejects.toThrow("Git project");
	expect(await checkout(server.db, root, "sub-test", false)).toBeUndefined();
	init();
	await expect(run()).rejects.toThrow("Commit");
	expect(await checkout(server.db, root, "sub-test", false)).toBeUndefined();
	commit();
	const folder = join(server.db.workspacesDir, "tree-sub-test");
	await mkdir(folder);
	await mkdir(join(folder, ".git"));
	await expect(run()).rejects.toThrow("checkout");
	expect(existsSync(folder)).toBe(true);
	await rm(folder, { recursive: true });
	await run();
	git("-C", folder, "switch", "-q", "-c", "user-work");
	await expect(run()).rejects.toThrow("assigned checkout");
	expect(git("-C", folder, "branch", "--show-current")).toBe("user-work");
});
it("does not give credit for an incomplete or unreadable revision", async () => {
	const { server, root, init, commit, git } = await setup();
	init();
	commit();
	const folder = join(root, "nested");
	await mkdir(folder);
	await expect(commands(folder).status()).rejects.toThrow("repository root");
	const finish = await startCheck(server.db, root, "make test");
	git("init", "-q", folder);
	await expect(commands(root).status()).rejects.toThrow("nested repositories");
	await expectPresent(finish)(0);
	await rm(folder, { recursive: true });
	const stored = await server.db.sqlite.get<{ revision: string | null }>(
		"SELECT revision FROM tome_app_verification WHERE folder=?",
		root,
	);
	expect(stored?.revision).toBeNull();
});
it("ties shell results to content, rejecting stale results, masked failures and interrupted checks", async () => {
	const { server, faux, chat, root, init, commit, status } = await setup();
	expect(checkLabel("npm test || true")).toBeUndefined();
	expect(checkLabel("npm test -- --token=x")).toBe("npm test");
	expect(checkLabel("node --test")).toBe("node --test");
	expect(await startCheck(server.db, root, "npm test")).toBeUndefined();
	init();
	commit();
	const test = join(root, "sample.test.cjs");
	await writeFile(test, "process.exitCode=1");
	const run = async (id: string) => {
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("bash", { command: "node --test" }, { id })]),
			fauxAssistantMessage("Checked."),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Run checks." });
		await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	};
	await run("fail");
	expect((await status()).check).toMatchObject({ label: "node --test", stale: false, exitCode: 1 });
	await writeFile(test, "process.exitCode=0");
	expect((await status()).check?.stale).toBe(true);
	await run("pass");
	expect((await status()).check).toMatchObject({ stale: false, exitCode: 0 });
	const slow = await startCheck(server.db, root, "go test");
	const next = await startCheck(server.db, root, "make test");
	await expectPresent(next)(null);
	await expectPresent(slow)(0);
	expect((await status()).check).toMatchObject({ exitCode: null, label: "make test" });
	const pending = await startCheck(server.db, root, "pytest");
	await writeFile(test, "changed");
	await expectPresent(pending)(0);
	expect((await status()).check?.stale).toBe(true);
	await symlink("note", join(root, "link"));
	const before = (await commands(root).status()).snapshot;
	await rm(join(root, "link"));
	await symlink("other", join(root, "link"));
	expect((await status()).snapshot).not.toBe(before);
}, 15000);

async function writer(fixture: Awaited<ReturnType<typeof setup>>, id: string) {
	const { server, project, chat, root, url, api } = fixture;
	const tree = expectPresent(await checkout(server.db, root, id, true));
	const child = await server.runtime.createChannel({
		agentId: project.id,
		parentChannelId: chat.id,
		startedBy: "subagent",
	});
	await server.db.sqlite.run("INSERT INTO tome_app_checkouts VALUES(?,?,?)", child.id, tree.folder, tree.branch);
	await server.db.createSubagent({
		id,
		parentChannelId: chat.id,
		childChannelId: child.id,
		parentAgentId: project.id,
		targetAgentId: project.id,
		kind: "subagent",
		role: "Writer",
		task: "Edit",
		readOnly: false,
	});
	const path = `${url}?channel=${chat.id}&worktree=${id}`;
	const inspect = () => api<WorktreeReview>(path);
	const act = (kind: string, snapshot: string, strategy?: string) =>
		api(path, { method: "POST", body: JSON.stringify({ kind, snapshot, strategy }) });
	return { id, path, tree, child, inspect, act };
}

it("reviews before fast-forwarding, rejects stale and unsafe actions and retires only an unshared clean checkout", async () => {
	const fixture = await setup();
	const { server, project, chat, git, init, commit, api, root } = fixture;
	init();
	commit();
	const { id, path, tree, child, inspect, act } = await writer(fixture, "sub-review");
	const close = vi.spyOn(server.computer, "closeTerminal");
	expect((await inspect()).status).toBe(409);
	await server.db.updateSubagent(id, { status: "completed" });
	expect((await api(path.replace(chat.id, child.id))).status).toBe(404);
	await writeFile(join(tree.folder, "note"), "draft");
	const dirty = (await inspect()).data;
	expect((await act("discard", dirty.snapshot)).status).toBe(409);
	expect((await act("integrate", dirty.snapshot)).status).toBe(409);
	git("-C", tree.folder, "add", "note");
	git("-C", tree.folder, "-c", "user.name=Local", "-c", "user.email=test@example.invalid", "commit", "-qm", "Work");
	const review = (await inspect()).data;
	expect(review.patch).toContain("+draft");
	expect((await act("resolve", review.snapshot)).status).toBe(409);
	const marker = join(root, ".git", "MERGE_HEAD");
	await writeFile(marker, `${git("rev-parse", "HEAD")}\n`);
	try {
		const blocked = await act("integrate", review.snapshot);
		expect(blocked.status).toBe(409);
		expect(JSON.stringify(blocked.data)).toContain("existing Git operation");
	} finally {
		await rm(marker);
	}
	const busy = vi.spyOn(server.runtime, "listChannels").mockResolvedValue([{ ...chat, busy: true }]);
	try {
		expect((await act("integrate", review.snapshot)).status).toBe(409);
	} finally {
		busy.mockRestore();
	}
	await writeFile(join(root, "other"), "local");
	expect((await act("integrate", review.snapshot)).status).toBe(409);
	expect(existsSync(join(root, "note"))).toBe(false);
	await rm(join(root, "other"));
	expect((await act("integrate", review.snapshot)).status).toBe(200);
	expect(await readFile(join(root, "note"), "utf8")).toBe("draft");
	expect((await act("discard", review.snapshot)).status).toBe(409);
	const current = (await inspect()).data;
	expect(current.integrateBlocked).toBeTruthy();
	await writeFile(join(tree.folder, ".gitignore"), "cache");
	git("-C", tree.folder, "add", ".gitignore");
	git("-C", tree.folder, "-c", "user.name=Local", "-c", "user.email=test@example.invalid", "commit", "-qm", "Ignore");
	await writeFile(join(tree.folder, "cache"), "keep");
	expect((await act("discard", (await inspect()).data.snapshot)).status).toBe(409);
	await rm(join(tree.folder, "cache"));
	git("-C", tree.folder, "switch", "-q", "-c", "someone-else");
	expect((await inspect()).status).toBe(409);
	git("-C", tree.folder, "switch", "-q", tree.branch);
	commit();
	const last = (await inspect()).data;
	expect(last.integration).toBe("diverged");
	expect((await act("integrate", last.snapshot)).status).toBe(409);
	expect(close).not.toHaveBeenCalled();
	const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
	close.mockRejectedValueOnce(new Error("The terminal no longer exists"));
	try {
		expect((await act("discard", last.snapshot)).status).toBe(200);
		expect(close).toHaveBeenCalledExactlyOnceWith(tree.folder);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("terminal"));
	} finally {
		close.mockRestore();
		warning.mockRestore();
	}
	expect(existsSync(tree.folder)).toBe(false);
	expect(git("branch", "--list", tree.branch)).toContain(tree.branch);
	expect((await inspect()).status).toBe(404);
	await expect(server.db.getAgent(project.id, child.id)).rejects.toThrow("worktree is unavailable");
});

async function parallelWriters(conflicting = false) {
	const fixture = await setup();
	const { server, git, init, commit } = fixture;
	init();
	git("config", "user.email", "local@example.invalid");
	git("config", "user.name", "Local");
	commit();
	const first = await writer(fixture, "sub-first"),
		second = await writer(fixture, "sub-second");
	for (const w of [first, second]) {
		const file = conflicting ? "note" : w.id;
		await writeFile(join(w.tree.folder, file), w.id);
		git("-C", w.tree.folder, "add", file);
		git("-C", w.tree.folder, "commit", "-qm", w.id);
		await server.db.updateSubagent(w.id, { status: "completed" });
	}
	const stale = (await second.inspect()).data;
	expect((await first.act("integrate", (await first.inspect()).data.snapshot)).status).toBe(200);
	return { ...fixture, second, stale };
}
it.each(["merge", "squash", "rebase"])(
	"integrates a second writer with %s and never applies the reviewed changes twice",
	async (strategy) => {
		const { api, url, git, root, second, stale } = await parallelWriters();
		const before = git("rev-parse", "HEAD");
		const review = (await second.inspect()).data;
		expect(review.integration).toBe("diverged");
		expect((await second.act("integrate", stale.snapshot, strategy)).status).toBe(409);
		expect((await second.act("integrate", review.snapshot, strategy)).status).toBe(200);
		expect(git("status", "--porcelain")).toBe("");
		for (const name of ["sub-first", "sub-second"]) expect(await readFile(join(root, name), "utf8")).toBe(name);
		expect(git("show", "-s", "--format=%P").split(" ")).toEqual(
			strategy === "merge" ? [before, review.head] : [before],
		);
		expect(git("rev-parse", second.tree.branch)).toBe(strategy === "rebase" ? git("rev-parse", "HEAD") : review.head);
		const latest = await api<{ patch: string }>(`${url}?commit=${git("rev-parse", "HEAD")}`);
		expect(latest.data.patch).toContain("+sub-second");
		expect(latest.data.patch).not.toContain("+sub-first");
		const done = (await second.inspect()).data;
		expect(done.integrateBlocked).toBe("Already integrated.");
		expect((await second.act("integrate", done.snapshot, strategy)).status).toBe(409);
	},
);

it("keeps conflicts out of the parent and asks the original writer to resolve them in its checkout", async () => {
	const { git, root, server, faux, second } = await parallelWriters(true);
	const before = git("rev-parse", "HEAD");
	const review = (await second.inspect()).data;
	expect(review.integration).toBe("conflict");
	for (const strategy of ["merge", "squash", "rebase"]) {
		expect((await second.act("integrate", review.snapshot, strategy)).status).toBe(409);
		expect(git("status", "--porcelain")).toBe("");
	}
	const command = (id: string, command: string) =>
		fauxAssistantMessage([fauxToolCall("bash", { command }, { id })], { stopReason: "toolUse" });
	faux.setResponses([
		command("merge", "git merge --no-edit main"),
		fauxAssistantMessage([fauxToolCall("write", { path: "note", content: "combined draft" }, { id: "resolve" })], {
			stopReason: "toolUse",
		}),
		command("commit", "git add note && git commit -m resolved"),
		fauxAssistantMessage("Resolved."),
	]);
	expect((await second.act("resolve", review.snapshot)).status).toBe(200);
	await waitFor(
		async () =>
			!(await server.runtime.isChannelRunning(second.child.id)) &&
			git("-C", second.tree.folder, "log", "-1", "--format=%s") === "resolved"
				? true
				: undefined,
		9000,
	);
	expect((await server.db.getChannel(second.child.id))?.opening).toContain("Resolve");
	expect(await readFile(join(second.tree.folder, "note"), "utf8")).toBe("combined draft");
	expect(await readFile(join(root, "note"), "utf8")).toBe("sub-first");
	expect(git("rev-parse", "HEAD")).toBe(before);
	expect(git("status", "--porcelain")).toBe("");
	expect((await second.act("integrate", review.snapshot)).status).toBe(409);
	const resolved = (await second.inspect()).data;
	expect(resolved.integration).toBe("linear");
	expect((await second.act("integrate", resolved.snapshot)).status).toBe(200);
	expect(await readFile(join(root, "note"), "utf8")).toBe("combined draft");
});

it("rolls back an intermediate rebase conflict even when the final trees merge cleanly", async () => {
	const { git, second } = await parallelWriters(true);
	const branch = second.tree.branch;
	const folder = second.tree.folder;
	git("-C", folder, "rm", "note");
	await writeFile(join(folder, "second.txt"), "Keep this edit");
	git("-C", folder, "add", "second.txt");
	git("-C", folder, "commit", "-qm", "Remove the conflicting addition");
	const before = git("rev-parse", "HEAD");
	const review = (await second.inspect()).data;
	expect(review.integration).toBe("diverged");
	expect((await second.act("integrate", review.snapshot, "rebase")).status).toBe(409);
	expect(git("rev-parse", "HEAD")).toBe(before);
	expect(git("-C", folder, "branch", "--show-current")).toBe(branch);
	expect(git("-C", folder, "rev-parse", "HEAD")).toBe(review.head);
	expect(git("-C", folder, "status", "--porcelain")).toBe("");
	expect((await second.act("integrate", review.snapshot, "merge")).status).toBe(200);
});

it.skipIf(process.platform === "win32")("keeps unreviewed edits from a rebase out of the parent", async () => {
	const { root, git, second } = await parallelWriters();
	const base = git("rev-parse", "HEAD");
	const review = (await second.inspect()).data;
	expect(review.integration).toBe("diverged");
	const hooks = join(root, ".git", "test-hooks");
	await mkdir(hooks);
	git("config", "core.hooksPath", hooks);
	await writeFile(
		join(hooks, "post-rewrite"),
		"#!/bin/sh\nset -e\necho changed > generated\ngit add generated\ngit commit -qm generated\n",
		{ mode: 0o700 },
	);
	const result = await second.act("integrate", review.snapshot, "rebase");
	expect(git("-C", second.tree.folder, "log", "-1", "--format=%s")).toBe("generated");
	expect(result.status).toBe(409);
	expect(git("rev-parse", "HEAD")).toBe(base);
	expect(existsSync(join(root, "generated"))).toBe(false);
});

it.skipIf(process.platform === "win32")(
	"keeps the original error when a rebase is rejected before it starts",
	async () => {
		const { root, git, second } = await parallelWriters();
		const base = git("rev-parse", "HEAD");
		const review = (await second.inspect()).data;
		const hooks = join(root, ".git", "test-hooks");
		await mkdir(hooks);
		git("config", "core.hooksPath", hooks);
		await writeFile(join(hooks, "pre-rebase"), "#!/bin/sh\nexit 1\n", { mode: 0o700 });
		const result = await second.act("integrate", review.snapshot, "rebase");
		expect(result.status).toBe(409);
		expect(JSON.stringify(result.data)).toContain("Git could not complete");
		expect(git("rev-parse", "HEAD")).toBe(base);
		expect(git("-C", second.tree.folder, "rev-parse", "HEAD")).toBe(review.head);
	},
);

it("sends no resolution when the writer no longer belongs to the original thread", async () => {
	const { server, second } = await parallelWriters(true);
	const { snapshot, canResolve } = (await second.inspect()).data;
	expect(canResolve).toBe(true);
	await server.db.sqlite.run("UPDATE tome_app_channels SET started_by='user' WHERE id=?", second.child.id);
	const response = await second.act("resolve", snapshot);
	expect(response.status).toBe(409);
	expect(JSON.stringify(response.data)).toContain("Check the subagent thread.");
	expect(await server.runtime.isChannelRunning(second.child.id)).toBe(false);
});

it("does not rebase over a late edit in a previously clean writer checkout", async () => {
	const { second, root } = await parallelWriters();
	const parent = commands(root),
		child = commands(second.tree.folder);
	const [base, tip] = await Promise.all([parent.status(), child.status()]);
	const comparison = await compareBranches(parent, base.head, tip.head);
	const file = join(second.tree.folder, "later");
	await writeFile(file, "in progress");
	await expect(integrate(parent, child, base, tip, comparison, "rebase")).rejects.toThrow("worktree changed");
	expect(await child.head()).toBe(tip.head);
	expect(await readFile(file, "utf8")).toBe("in progress");
	expect(await parent.head()).toBe(base.head);
});

it("preserves ignored work during a rebase, including paths in intermediate commits", async () => {
	const { second, git, root } = await parallelWriters();
	const folder = second.tree.folder;
	await writeFile(join(root, ".git", "info", "exclude"), "report\ncache/\n");
	const report = join(folder, "report");
	await writeFile(report, "tracked briefly");
	git("-C", folder, "add", "-f", "report");
	git("-C", folder, "commit", "-qm", "Track a report");
	git("-C", folder, "rm", "report");
	git("-C", folder, "commit", "-qm", "Stop tracking reports");
	await writeFile(report, "private report");
	const parent = git("rev-parse", "HEAD");
	const review = (await second.inspect()).data;
	expect(review.integration).toBe("diverged");
	expect((await second.act("integrate", review.snapshot, "rebase")).status).toBe(409);
	expect(await readFile(report, "utf8")).toBe("private report");
	expect(git("rev-parse", "HEAD")).toBe(parent);
	expect(git("-C", folder, "rev-parse", "HEAD")).toBe(review.head);
	await rm(report);
	await mkdir(join(folder, "cache"));
	const cache = join(folder, "cache", "note");
	await writeFile(cache, "private cache");
	expect((await second.act("integrate", (await second.inspect()).data.snapshot, "rebase")).status).toBe(200);
	expect(await readFile(cache, "utf8")).toBe("private cache");
});

it("prevents rebase from replacing ignored files tracked by the parent, while merge remains available", async () => {
	const { second, git, root } = await parallelWriters();
	const folder = second.tree.folder;
	await writeFile(join(root, ".git", "info", "exclude"), "local/\n");
	await mkdir(join(root, "local"));
	await writeFile(join(root, "local", "config"), "parent");
	git("add", "-f", "local/config");
	git("commit", "-qm", "Add config");
	await mkdir(join(folder, "local"));
	const config = join(folder, "local", "config");
	await writeFile(config, "private config");
	const review = (await second.inspect()).data;
	expect(review.integration).toBe("diverged");
	expect((await second.act("integrate", review.snapshot, "rebase")).status).toBe(409);
	expect(await readFile(config, "utf8")).toBe("private config");
	expect(git("-C", folder, "rev-parse", "HEAD")).toBe(review.head);
	expect((await second.act("integrate", review.snapshot, "merge")).status).toBe(200);
	expect(await readFile(config, "utf8")).toBe("private config");
});

it("distinguishes an inherited shared checkout from a separate writer branch", async () => {
	const fixture = await setup();
	const { server, project, init, commit } = fixture;
	init();
	commit();
	const { child, tree } = await writer(fixture, "sub-owner");
	const shared = await server.runtime.createChannel({
		agentId: project.id,
		parentChannelId: child.id,
		startedBy: "subagent",
	});
	const nested = await server.db.createSubagent({
		parentChannelId: child.id,
		childChannelId: shared.id,
		parentAgentId: project.id,
		targetAgentId: project.id,
		kind: "subagent",
		role: "Reader",
		task: "Read",
		readOnly: true,
	});
	expect((await server.db.getAgent(project.id, nested.childChannelId))?.workspaceDir).toBe(tree.folder);
	expect(nested.branch).toBeUndefined();
});

it("shows both sides when a new untracked file replaces a staged deletion at the same path", async () => {
	const { init, root, git, commit, api, url, status } = await setup();
	init();
	const file = join(root, "draft");
	await writeFile(file, "original\n");
	git("add", "draft");
	commit();
	git("rm", "--cached", "draft");
	await writeFile(file, "replacement\n");
	const { snapshot } = await status();
	const patch = async (staged: number) =>
		(await api<{ patch: string }>(`${url}?file=draft&snapshot=${snapshot}&staged=${staged}`)).data.patch;
	expect(await patch(1)).toContain("-original");
	expect(await patch(0)).toContain("+replacement");
	expect(git("diff", "--cached", "--name-status")).toBe("D\tdraft");
	expect(await readFile(file, "utf8")).toBe("replacement\n");
});

it("keeps locked checkouts open and rechecks ignored files written as a terminal closes", async () => {
	const fixture = await setup();
	const { server, git, init, commit } = fixture;
	init();
	await writeFile(join(fixture.root, ".gitignore"), "autosave\n");
	git("add", ".gitignore");
	commit();
	const { id, tree, inspect, act } = await writer(fixture, "sub-cleanup");
	await server.db.updateSubagent(id, { status: "completed" });
	const { snapshot } = (await inspect()).data;
	const close = vi.spyOn(server.computer, "closeTerminal");
	try {
		git("worktree", "lock", tree.folder);
		expect((await inspect()).data.discardBlocked).toMatch(/locked/);
		expect((await act("discard", snapshot)).status).toBe(409);
		expect(close).not.toHaveBeenCalled();
		git("worktree", "unlock", tree.folder);
		const draft = join(tree.folder, "autosave");
		close.mockImplementationOnce(async () => writeFile(draft, "unsaved work"));
		expect((await act("discard", snapshot)).status).toBe(409);
		expect(await readFile(draft, "utf8")).toBe("unsaved work");
		expect((await inspect()).data.discardBlocked).toMatch(/ignored/);
	} finally {
		close.mockRestore();
	}
});

it.skipIf(!hasNamedTerminals())(
	"retires only the approved checkout’s persistent terminals before removal",
	async () => {
		const fixture = await setup();
		const { server, chat, root, init, commit } = fixture;
		init();
		commit();
		const { id, child, tree, inspect, act } = await writer(fixture, "sub-terminal");
		await server.db.updateSubagent(id, { status: "completed" });
		const parent = chatTerminals(server.db.dataDir, chat.id, root);
		const assigned = chatTerminals(server.db.dataDir, child.id, tree.folder);
		try {
			await parent.open("preview");
			await assigned.open("preview");
			await assigned.open("tasks");
			const review = (await inspect()).data;
			expect((await act("discard", "0".repeat(64))).status).toBe(409);
			expect(await assigned.list()).toHaveLength(2);
			expect((await act("discard", review.snapshot)).status).toBe(200);
			expect(await assigned.list()).toEqual([]);
			expect(await parent.list()).toEqual(["preview"]);
		} finally {
			for (const sessions of [assigned, parent])
				for (const name of await sessions.list()) await sessions.close(name);
		}
	},
);

it.each(["assume-unchanged", "skip-worktree"])(
	"keeps local edits hidden by %s even if added after discard review",
	async (flag) => {
		const fixture = await setup();
		const { server, root, git, init, commit } = fixture;
		init();
		await writeFile(join(root, "config"), "tracked");
		git("add", "config");
		commit();
		const { id, tree, act, inspect } = await writer(fixture, "sub-private");
		await server.db.updateSubagent(id, { status: "completed" });
		const review = (await inspect()).data;
		expect(review.discardBlocked).toBeUndefined();
		git("-C", tree.folder, "update-index", `--${flag}`, "config");
		await writeFile(join(tree.folder, "config"), "local edit");
		expect(git("-C", tree.folder, "status", "--porcelain")).toBe("");
		expect((await act("discard", review.snapshot)).status).toBe(409);
		expect(await readFile(join(tree.folder, "config"), "utf8")).toBe("local edit");
		expect((await inspect()).data.discardBlocked).toBeTruthy();
	},
);

it("advances the parent branch even when its merge defaults request a squash", async () => {
	const { second, git } = await parallelWriters();
	git("config", "branch.main.mergeOptions", "--squash");
	const review = (await second.inspect()).data;
	expect((await second.act("integrate", review.snapshot, "merge")).status).toBe(200);
	expect(git("show", "HEAD:sub-second")).toBe("sub-second");
	expect(git("rev-parse", "HEAD^2")).toBe(review.head);
	expect(git("status", "--porcelain")).toBe("");
});

it("keeps a worktree when another project starts using a folder inside it", async () => {
	const fixture = await setup();
	const { server, root, git, init, commit } = fixture;
	init();
	await mkdir(join(root, "docs"));
	await writeFile(join(root, "docs", "manual"), "project notes");
	git("add", "docs");
	commit();
	const { id, tree, act, inspect } = await writer(fixture, "sub-team");
	await server.db.updateSubagent(id, { status: "completed" });
	await server.db.createProject({ name: "Sibling", workspaceDir: `${tree.folder}-other` });
	const review = (await inspect()).data;
	expect(review.discardBlocked).toBeUndefined();
	const docs = join(tree.folder, "docs");
	await server.db.createProject({ name: "Manual", workspaceDir: docs });
	expect((await act("discard", review.snapshot)).status).toBe(409);
	expect((await inspect()).data.discardBlocked).toMatch(/another conversation or project/i);
	expect(await readFile(join(docs, "manual"), "utf8")).toBe("project notes");
});
