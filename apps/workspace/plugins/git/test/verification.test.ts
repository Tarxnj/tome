import { expectPresent } from "../../../../../test/expect-present.ts";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { writeFile, readFile, symlink, rm, mkdir } from "node:fs/promises";
import { expect, it } from "vitest";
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
	expect((await act("discard", last.snapshot)).status).toBe(200);
	expect(existsSync(tree.folder)).toBe(false);
	expect(git("branch", "--list", tree.branch)).toContain(tree.branch);
	expect((await inspect()).status).toBe(404);
	await expect(server.db.getAgent(project.id, child.id)).rejects.toThrow("worktree is unavailable");
}, 15000);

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
		const { git, root, second, stale } = await parallelWriters();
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
		const done = (await second.inspect()).data;
		expect(done.integrateBlocked).toBe("Already integrated.");
		expect((await second.act("integrate", done.snapshot, strategy)).status).toBe(409);
	},
	15000,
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
}, 15000);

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
}, 15000);
