import { fauxProvider, fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile, readFile, unlink, mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { changeDuringGit } from "./change-during-git.js";
import { reviewQuote } from "../server/review-revisions.js";
import { reviews } from "../server/reviews.js";
import * as revision from "../server/revision.js";
import { createTestHost } from "../../../src/extensions/testing.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function project(autoApprove = false) {
	const { host, request, dispose } = await createTestHost();
	onTestFinished(dispose);
	const project = await host.db.createProject({ name: "Review", projectMachine: "" });
	const chat = await host.runtime.createChannel({
		agentId: project.id,
		...(autoApprove && { approvalMode: "auto_approve" }),
	});
	const root = project.workspaceDir;
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	git("init", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "local@example.invalid");
	await writeFile(join(root, "notes.txt"), "before\nkept\n");
	git("add", "notes.txt");
	git("commit", "-m", "First");
	const base = git("rev-parse", "HEAD");
	await writeFile(join(root, "notes.txt"), "after\nkept\n");
	git("commit", "-am", "Second");
	const head = git("rev-parse", "HEAD");
	const url = `/api/projects/${project.id}/git/reviews?channel=${chat.id}`;
	const post = (action: object) =>
		request(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(action),
		});
	return { host, request, project, chat, root, git, base, head, url, post };
}

function comment(base: string, head: string, extra: object = {}) {
	return {
		kind: "comment",
		requestId: randomUUID(),
		selection: { kind: "commits", base, head },
		path: "notes.txt",
		anchor: { side: "new", line: 1 },
		body: "Keep this wording?",
		...extra,
	};
}

it("treats a truncated or multi-file diff as unanchorable instead of reporting a server error", () => {
	const patch = "--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-before\n+after\n";
	for (const input of [patch.slice(0, patch.indexOf("+after")), patch.repeat(2)]) {
		expect(() => reviewQuote(input, { side: "new", line: 1 })).toThrow(expect.objectContaining({ status: 409 }));
	}
});

it("resolves a manual comparison to pinned commits and captures the selected file", async () => {
	const { request, url, base, head } = await project();
	const response = await request(`${url}&base=HEAD~1&head=HEAD`);
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({
		selection: { kind: "commits", base, head },
		files: [{ path: "notes.txt", status: "M" }],
	});
	const file = await request(`${url}&base=${base}&head=${head}&file=notes.txt`);
	expect(file.status).toBe(200);
	expect(await file.json()).toMatchObject({
		path: "notes.txt",
		patch: expect.stringContaining("-before\n+after"),
		outdated: false,
		threads: [],
	});
});

it("saves old and new line identities, replies, resolution and prior revisions without changing Git", async () => {
	const { request, url, base, head, post, git, root } = await project();
	const before = git("status", "--porcelain=v2");
	const index = git("write-tree");
	const created = await post(comment(base, head));
	expect(created.status).toBe(200);
	const review = await created.json();
	expect(review.threads).toMatchObject([
		{
			anchor: { side: "new", line: 1 },
			quote: "after",
			resolved: false,
			version: 1,
			posts: [{ body: "Keep this wording?" }],
		},
	]);
	const old = await post(comment(base, head, { anchor: { side: "old", line: 1 }, body: "Previous wording" }));
	expect((await old.json()).threads[1]).toMatchObject({ anchor: { side: "old", line: 1 }, quote: "before" });
	expect(git("status", "--porcelain=v2")).toBe(before);
	expect(git("write-tree")).toBe(index);
	const thread = review.threads[0];
	const reply = await post({
		kind: "reply",
		requestId: randomUUID(),
		review: review.id,
		thread: thread.id,
		body: "Yes, keep it.",
	});
	expect(reply.status).toBe(200);
	const replied = (await reply.json()).threads[0];
	expect(replied.posts.map((post: { body: string }) => post.body)).toEqual(["Keep this wording?", "Yes, keep it."]);
	const resolved = await post({
		kind: "resolve",
		requestId: randomUUID(),
		review: review.id,
		thread: thread.id,
		version: replied.version,
		resolved: true,
	});
	expect(resolved.status).toBe(200);
	const resolvedThread = (await resolved.json()).threads[0];
	expect(resolvedThread.resolved).toBe(true);
	expect(
		(
			await post({
				kind: "resolve",
				requestId: randomUUID(),
				review: review.id,
				thread: thread.id,
				version: replied.version,
				resolved: false,
			})
		).status,
	).toBe(409);
	expect(
		(
			await post({
				kind: "resolve",
				requestId: randomUUID(),
				review: review.id,
				thread: thread.id,
				version: resolvedThread.version,
				resolved: false,
			})
		).status,
	).toBe(200);
	await writeFile(join(root, "notes.txt"), "later\nkept\n");
	git("commit", "-am", "Third");
	const pinned = await request(`${url}&base=${base}&head=${head}&file=notes.txt`);
	expect(await pinned.json()).toMatchObject({
		selection: { base, head },
		patch: expect.stringContaining("+after"),
		outdated: true,
	});
	expect(await (await request(`${url}&id=${review.id}`)).json()).toMatchObject({
		outdated: true,
		threads: [{ resolved: false }, { quote: "before" }],
	});
	expect(await (await request(url)).json()).toMatchObject([{ id: review.id, path: "notes.txt", open: 2, total: 2 }]);
});

it("captures working and staged patches and preserves them after edits and staging advance", async () => {
	const { request, url, base, head, post, git, root, project: current, chat } = await project();
	await writeFile(join(root, "notes.txt"), "working\nkept\n");
	const repoUrl = `/api/projects/${current.id}/git?channel=${chat.id}`;
	const { snapshot } = await (await request(repoUrl)).json();
	const selection = { kind: "working", snapshot, staged: false };
	const view = await request(`${url}&snapshot=${snapshot}&file=notes.txt`);
	expect(await view.json()).toMatchObject({ selection, patch: expect.stringContaining("+working"), outdated: false });
	const action = comment(base, head, { selection });
	const review = await (await post(action)).json();
	git("add", "notes.txt");
	await writeFile(join(root, "notes.txt"), "newer\nkept\n");
	const next = await (await request(repoUrl)).json();
	const staged = { kind: "working", snapshot: next.snapshot, staged: true };
	const stagedReview = await post(comment(base, head, { selection: staged, body: "In the index" }));
	expect((await stagedReview.json()).threads[0].quote).toBe("working");
	expect(
		(await post(comment(base, head, { selection: { ...selection, snapshot: next.snapshot }, path: "missing.txt" })))
			.status,
	).toBe(404);
	const captured = await (await request(`${url}&id=${review.id}`)).json();
	expect(captured).toMatchObject({
		patch: expect.stringContaining("+working"),
		outdated: true,
		threads: [{ quote: "working" }],
	});
	expect(captured.patch).not.toContain("+newer");
	expect((await post(action)).status).toBe(200);
	expect((await (await request(`${url}&id=${review.id}`)).json()).threads).toHaveLength(1);
	expect(git("show", ":notes.txt")).toBe("working\nkept");
	const unknownSnapshot = "0".repeat(64);
	expect((await request(`${url}&snapshot=${unknownSnapshot}&file=notes.txt`)).status).toBe(409);
});

it("requires valid revisions and exact file and side identities, including added and deleted files", async () => {
	const { request, url, base, head, post, root, git } = await project();
	for (const ref of ["--output=/tmp/stolen", "HEAD:notes.txt", "HEAD..main", "$(touch stolen)", "HEAD\0"]) {
		expect((await request(`${url}&base=${encodeURIComponent(ref)}&head=HEAD`)).status).toBe(400);
	}
	expect((await request(`${url}&base=missing&head=HEAD`)).status).toBe(409);
	expect((await request(`${url}&base=${base}&head=${head}&file=../notes.txt`)).status).toBe(400);
	for (const path of ["/etc/passwd", "C:/secret", "notes.txt/..", "not-in-diff"]) {
		expect((await post(comment(base, head, { path }))).status).toBe(path === "not-in-diff" ? 404 : 400);
	}
	expect((await post(comment(base, head, { anchor: { side: "new", line: 300 } }))).status).toBe(409);
	expect(
		(await post(comment(base, head, { selection: { kind: "commits", base: "HEAD~1", head: "HEAD" } }))).status,
	).toBe(400);
	await unlink(join(root, "notes.txt"));
	await writeFile(join(root, "-new Montréal.txt"), "added\n");
	await writeFile(join(root, "image.bin"), Uint8Array.of(0, 255, 1));
	git("add", "-A");
	git("commit", "-m", "Add and remove");
	const next = git("rev-parse", "HEAD");
	expect((await post(comment(head, next, { anchor: { side: "new", line: 1 } }))).status).toBe(409);
	const removed = await post(comment(head, next, { anchor: { side: "old", line: 1 } }));
	expect((await removed.json()).threads[0].quote).toBe("after");
	expect(
		(await post(comment(head, next, { path: "-new Montréal.txt", anchor: { side: "old", line: 1 } }))).status,
	).toBe(409);
	const added = await post(comment(head, next, { path: "-new Montréal.txt" }));
	expect((await added.json()).threads[0].quote).toBe("added");
	expect((await post(comment(head, next, { path: "image.bin" }))).status).toBe(409);
});

it("keeps reviews within the authorized chat, project and repository root", async () => {
	const { host, request, url, project: current, chat, base, head, post } = await project();
	const review = await (await post(comment(base, head))).json();
	expect((await fetch(host.url + url)).status).toBe(401);
	expect((await fetch(host.url + url, { headers: { authorization: "Bearer guest" } })).status).toBe(401);
	const sibling = await host.runtime.createChannel({ agentId: current.id });
	const siblingUrl = url.replace(chat.id, sibling.id);
	expect(await (await request(siblingUrl)).json()).toEqual([]);
	expect((await request(`${siblingUrl}&id=${review.id}`)).status).toBe(404);
	expect(
		(
			await request(siblingUrl, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					kind: "reply",
					requestId: randomUUID(),
					review: review.id,
					thread: review.threads[0].id,
					body: "Outside",
				}),
			})
		).status,
	).toBe(404);
	const other = await host.db.createProject({ name: "Other", projectMachine: "" });
	expect((await request(url.replace(current.id, other.id))).status).toBe(404);
	expect((await request(url.replace(`?channel=${chat.id}`, ""))).status).toBe(400);
	await host.db.updateAgent(current.id, { workspaceDir: other.workspaceDir });
	expect(await (await request(url)).json()).toEqual([]);
	expect((await request(`${url}&id=${review.id}`)).status).toBe(404);
});

it("appends concurrent replies without loss and makes create, reply and state retries idempotent", async () => {
	const { request, url, base, head, post } = await project();
	const action = comment(base, head);
	const responses = await Promise.all([post(action), post(action)]);
	for (const response of responses) expect(response.status).toBe(200);
	const review = await responses[0]?.json();
	expect(review.threads).toHaveLength(1);
	expect((await post({ ...action, body: "Changed" })).status).toBe(409);
	const reply = {
		kind: "reply",
		requestId: randomUUID(),
		review: review.id,
		thread: review.threads[0].id,
		body: "One",
	};
	const requests = await Promise.all([
		post(reply),
		post(reply),
		post({ ...reply, requestId: randomUUID(), body: "Two" }),
	]);
	for (const response of requests) expect(response.status).toBe(200);
	const updated = await (await request(`${url}&id=${review.id}`)).json();
	expect(updated.threads[0].posts.map((post: { body: string }) => post.body).sort()).toEqual(
		["Keep this wording?", "One", "Two"].sort(),
	);
	const resolve = {
		kind: "resolve",
		requestId: randomUUID(),
		review: review.id,
		thread: review.threads[0].id,
		version: updated.threads[0].version,
		resolved: true,
	};
	for (const response of await Promise.all([post(resolve), post(resolve)])) expect(response.status).toBe(200);
	const saved = await (await request(`${url}&id=${review.id}`)).json();
	expect(saved.threads[0].version).toBe(updated.threads[0].version + 1);
	expect((await post({ ...reply, requestId: randomUUID(), thread: randomUUID() })).status).toBe(404);
});

it("recovers stored patches, threads and accepted request receipts after the host restarts", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "review-restart-"));
	let host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	onTestFinished(async () => {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	});
	const project = await host.db.createProject({ name: "Durable review", projectMachine: "" });
	const chat = await host.runtime.createChannel({ agentId: project.id });
	const git = (...args: string[]) => execFileSync("git", args, { cwd: project.workspaceDir, encoding: "utf8" }).trim();
	git("init", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "local@example.invalid");
	git("commit", "--allow-empty", "-m", "Start");
	await writeFile(join(project.workspaceDir, "notes.txt"), "durable\n");
	const path = `/api/projects/${project.id}/git?channel=${chat.id}`;
	const request = (path: string, init: RequestInit = {}) =>
		fetch(host.url + path, { ...init, headers: { "content-type": "application/json", "x-tome-token": host.token } });
	const { snapshot } = await (await request(path)).json();
	const action = comment(git("rev-parse", "HEAD"), git("rev-parse", "HEAD"), {
		selection: { kind: "working", snapshot, staged: false },
	});
	const endpoint = path.replace("/git?", "/git/reviews?");
	const transaction = host.db.sqlite.transaction.bind(host.db.sqlite);
	const lost = vi.spyOn(host.db.sqlite, "transaction").mockImplementationOnce(async (callback) => {
		await transaction(callback);
		throw new Error("Response lost after committing the review.");
	});
	try {
		expect((await request(endpoint, { method: "POST", body: JSON.stringify(action) })).status).toBe(500);
	} finally {
		lost.mockRestore();
	}
	const [result] = await (await request(endpoint)).json();
	await host.close();
	await writeFile(join(project.workspaceDir, "notes.txt"), "new first line\ndurable\n");
	git("add", "notes.txt");
	git("commit", "-m", "Move the reviewed line");
	host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const saved = await (await request(`${endpoint}&id=${result.id}`)).json();
	expect(saved).toMatchObject({
		outdated: true,
		patch: expect.stringContaining("+durable"),
		threads: [{ posts: [{ body: "Keep this wording?" }] }],
	});
	const retry = await request(endpoint, { method: "POST", body: JSON.stringify(action) });
	expect(retry.status).toBe(200);
	expect((await retry.json()).threads).toHaveLength(1);
	const reply = await request(endpoint, {
		method: "POST",
		body: JSON.stringify({
			kind: "reply",
			requestId: randomUUID(),
			review: saved.id,
			thread: saved.threads[0].id,
			body: "This moved to line two.",
		}),
	});
	expect(reply.status).toBe(200);
	expect(await reply.json()).toMatchObject({
		outdated: true,
		threads: [
			{
				anchor: { side: "new", line: 1 },
				quote: "durable",
				posts: [{ body: "Keep this wording?" }, { body: "This moved to line two." }],
			},
		],
	});
	expect(git("show", "HEAD:notes.txt")).toBe("new first line\ndurable");
	await writeFile(join(project.workspaceDir, "notes.txt"), "one\ntwo\ndurable\n");
	const next = await (await request(path)).json();
	const move = {
		kind: "move",
		review: saved.id,
		thread: saved.threads[0].id,
		version: 2,
		requestId: randomUUID(),
		selection: { kind: "working", snapshot: next.snapshot, staged: false },
		path: "notes.txt",
		anchor: { side: "new", line: 3 },
	};
	const moved = await (await request(endpoint, { method: "POST", body: JSON.stringify(move) })).json();
	expect(moved.threads).toMatchObject([{ version: 3, origin: { review: saved.id, quote: "durable" } }]);
	await host.close();
	await writeFile(join(project.workspaceDir, "notes.txt"), "newer\n");
	host = await createTomeServer({ dataDir, port: 0, webDistDir: null });
	const retried = await (await request(endpoint, { method: "POST", body: JSON.stringify(move) })).json();
	expect(retried).toMatchObject({ id: moved.id, outdated: true, threads: moved.threads });
	expect((await (await request(`${endpoint}&id=${saved.id}`)).json()).patch).toBe(saved.patch);
});

it.each([true, false])(
	"isolates the exact file when a path changes between a file and directory (file first: %s)",
	async (fileFirst) => {
		const { request, url, post, git, root, project: current, chat } = await project();
		const before = fileFirst ? "target" : "target/child.txt";
		const after = fileFirst ? "target/child.txt" : "target";
		if (!fileFirst) await mkdir(join(root, "target"));
		await writeFile(join(root, before), "previous file\n");
		git("add", "target");
		git("commit", "-m", "Target");
		const base = git("rev-parse", "HEAD");
		await rm(join(root, "target"), { recursive: true });
		if (fileFirst) await mkdir(join(root, "target"));
		await writeFile(join(root, after), "new file\n");
		git("add", "-A");
		const repoUrl = `/api/projects/${current.id}/git?channel=${chat.id}`;
		const { snapshot } = await (await request(repoUrl)).json();
		const staged = await post(
			comment(base, base, {
				selection: { kind: "working", snapshot, staged: true },
				path: before,
				anchor: { side: "old", line: 1 },
			}),
		);
		expect(staged.status).toBe(200);
		expect((await staged.json()).threads[0].quote).toBe("previous file");
		git("commit", "-m", "Replace target");
		const head = git("rev-parse", "HEAD");
		const removed = await post(comment(base, head, { path: before, anchor: { side: "old", line: 1 } }));
		expect(removed.status).toBe(200);
		const deleted = await removed.json();
		expect(deleted.threads[0].quote).toBe("previous file");
		expect(deleted.patch).not.toContain("+new file");
		const added = await post(comment(base, head, { path: after }));
		expect(added.status).toBe(200);
		expect((await added.json()).threads[0].quote).toBe("new file");
		expect((await request(`${url}&base=${base}&head=${head}&file=target/missing`)).status).toBe(404);
	},
);

it("keeps literal unusual file names and validates CRLF, context and missing final newline anchors", async () => {
	const { request, url, base, head, post, git, root } = await project();
	const path = process.platform === "win32" ? "odd [quote] #雪.txt" : 'odd "quote"\tline\n雪.txt';
	await writeFile(join(root, path), "carriage\r\nlast");
	git("-c", "core.autocrlf=false", "add", "--", path);
	git("commit", "-m", "Unusual path");
	const next = git("rev-parse", "HEAD");
	const listing = await (await request(`${url}&base=${head}&head=${next}`)).json();
	expect(listing.files).toEqual([{ path, status: "A" }]);
	const response = await post(comment(head, next, { path, anchor: { side: "new", line: 2 } }));
	expect(response.status).toBe(200);
	expect((await response.json()).threads[0].quote).toBe("last");
	const context = await post(comment(base, head, { anchor: { side: "old", line: 2 } }));
	expect((await context.json()).threads[0].quote).toBe("kept");
	for (const extra of [
		{ body: " " },
		{ anchor: { side: "new", line: 0 } },
		{ anchor: { side: "new", line: 1.5 } },
		{ path: "bad\0path" },
	]) {
		expect((await post(comment(base, head, extra))).status).toBe(400);
	}
});

it("resolves tags, Unicode branch names and the current revision shorthand without treating input as shell text", async () => {
	const { request, url, git, base, head, root } = await project();
	git("branch", "feature/雪");
	const literal = `literal;touch\${IFS}owned`;
	git("branch", literal);
	git("tag", "-a", "stable", "-m", "Release");
	for (const revision of ["feature/雪", "stable", "@", literal]) {
		const response = await request(`${url}&base=HEAD~1&head=${encodeURIComponent(revision)}`);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ selection: { kind: "commits", base, head } });
	}
	expect(await (await request(`${url}&base=${head}&head=${head}`)).json()).toMatchObject({ files: [] });
	await expect(readFile(join(root, "owned"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("reads the actual pinned commit objects when replacement refs change the repository view", async () => {
	const { request, url, git, root, base, head } = await project();
	await writeFile(join(root, "notes.txt"), "replacement\nkept\n");
	git("commit", "-am", "Replacement");
	git("replace", head, git("rev-parse", "HEAD"));
	const response = await request(`${url}&base=${base}&head=${head}&file=notes.txt`);
	expect(response.status).toBe(200);
	const review = await response.json();
	expect(review.patch).toContain("+after");
	expect(review.patch).not.toContain("+replacement");
});

it("rejects incomplete selectors and nested repository roots on the host", async () => {
	const { host, request, url, project: current, root } = await project();
	for (const query of [
		"&base=&head=HEAD",
		"&base=HEAD",
		"&head=HEAD",
		`&base=${"a".repeat(257)}&head=HEAD`,
		"&file=notes.txt",
		`&snapshot=${"a".repeat(64)}`,
	]) {
		expect((await request(url + query)).status).toBe(400);
	}
	expect((await request(url, { method: "PUT" })).status).toBe(404);
	const nested = join(root, "nested");
	await mkdir(nested);
	await host.db.updateAgent(current.id, { workspaceDir: nested });
	const response = await request(`${url}&base=HEAD~1&head=HEAD`);
	expect(response.status).toBe(409);
	expect((await response.json()).error).toMatch(/repository root/);
});

it.skipIf(process.platform === "win32")(
	"rejects a working patch that changes during capture without saving a thread or writing the index",
	async () => {
		const { request, url, root, base, head, post, project: current, chat } = await project();
		await writeFile(join(root, "notes.txt"), "reviewed\nkept\n");
		const repoUrl = `/api/projects/${current.id}/git?channel=${chat.id}`;
		const { snapshot } = await (await request(repoUrl)).json();
		const index = await readFile(join(root, ".git", "index"));
		await changeDuringGit("--src-prefix=a/", "notes.txt", "changed during capture\n", async () => {
			const response = await post(comment(base, head, { selection: { kind: "working", snapshot, staged: false } }));
			expect(response.status).toBe(409);
			expect((await response.json()).error).toMatch(/Revision changed/);
			await writeFile(join(root, "notes.txt"), "reviewed\nkept\n");
			const preview = await request(`${repoUrl}&file=notes.txt&snapshot=${snapshot}`);
			expect(preview.status).toBe(409);
			expect((await preview.json()).error).toMatch(/Revision changed/);
		});
		expect(await (await request(url)).json()).toEqual([]);
		expect(await readFile(join(root, ".git", "index"))).toEqual(index);
	},
);

async function reviewChat() {
	const fixture = await project(true);
	const model = fauxProvider({ provider: "code-feedback", models: [{ id: "model", name: "Review" }] });
	fixture.host.auth.models.setProvider(model.provider);
	await fixture.host.db.updateSettings({
		defaultProvider: "code-feedback",
		defaultModel: "model",
		onboardingCompleted: true,
	});
	return { ...fixture, model };
}

it("keeps a resent review accessible after an agent reply until another private comment", async () => {
	const { host, request, url, base, head, post, chat, root, project: current, model } = await reviewChat();
	const saved = await (await post(comment(base, head))).json();
	const review = saved.id,
		thread = saved.threads[0].id;
	const answer = async (call: string, version: number, body: string) => {
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"git_review",
						{ action: "reply", review, thread, version: version || 1, body },
						{ id: call },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Reviewed."),
		]);
		const action = { kind: "send", requestId: randomUUID(), review, threads: [{ id: thread, version }] };
		if (version === 0) await host.runtime.sendMessage(chat.id, { content: "Check this." });
		else expect((await post(action)).status).toBe(200);
		await vi.waitFor(async () => expect(await host.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 8000 });
		const result = await (await request(`${url}&id=${review}`)).json();
		return result.threads[0];
	};
	expect((await answer("before", 0, "Not shared")).version).toBe(1);
	expect((await answer("first", 1, "First reply")).version).toBe(2);
	expect((await answer("second", 2, "Second reply")).posts).toMatchObject([
		{ body: "Keep this wording?" },
		{ body: "First reply" },
		{ body: "Second reply" },
	]);
	await post({ kind: "reply", thread, review, requestId: randomUUID(), body: "Private follow-up" });
	const store = reviews(host.db.sqlite, { project: current.id, channel: chat.id, folder: root });
	await expect(
		store.act({ kind: "reply", thread, review, requestId: randomUUID(), body: "No" }, { version: 3 }),
	).rejects.toMatchObject({ status: 409 });
	expect((await answer("third", 4, "Third reply")).version).toBe(5);
	const retry = { kind: "reply" as const, thread, review, requestId: randomUUID(), body: "Crash retry" };
	for (let index = 0; index < 2; index++) {
		const after = await store.act(retry, { version: 5 });
		expect(after.threads[0]?.version).toBe(6);
		expect(after.threads[0]?.posts.filter((post) => post.body === retry.body)).toHaveLength(1);
	}
});

it("rejects a selection over 64 KiB without granting or submitting any thread", async () => {
	const { host, post, base, head, chat } = await reviewChat();
	const body = "é".repeat(7900);
	const {
		id: review,
		threads: [{ id: thread }],
	} = await (await post(comment(base, head, { body }))).json();
	for (let index = 0; index < 4; index++)
		expect((await post({ kind: "reply", review, thread, body, requestId: randomUUID() })).status).toBe(200);
	const response = await post({
		kind: "send",
		requestId: randomUUID(),
		review,
		threads: [{ id: thread, version: 5 }],
	});
	expect(response.status).toBe(413);
	expect((await host.runtime.getChannelDetail(chat.id))?.messages).toHaveLength(0);
});

it("sends only selected posts once and lets the agent reply and resolve without exposing unsent comments", async () => {
	const { host, request, url, base, head, post, chat, root, model } = await reviewChat();
	await writeFile(join(root, "not-sent.txt"), "Unsaved reference text.", "utf8");
	const first = await (
		await post(
			comment(base, head, { anchor: { side: "new", line: 1, endLine: 2 }, body: "Please reconsider @not-sent.txt" }),
		)
	).json();
	const thread = first.threads[0].id,
		review = first.id;
	const other = await (await post(comment(base, head, { body: "Not for the agent." }))).json();
	const send = { kind: "send", requestId: randomUUID(), review, threads: [{ id: thread, version: 1 }] };
	const call = (id: string, action: object) =>
		fauxAssistantMessage([fauxToolCall("git_review", { review, ...action }, { id })], { stopReason: "toolUse" });
	const observed: string[] = [];
	let declared = false;
	model.setResponses([
		(ctx) => {
			observed.push(JSON.stringify(ctx.messages));
			declared = getCurrentTools(ctx.messages).some((t) => t.name === "git_review");
			return call("list", { action: "list" });
		},
		(ctx) => {
			observed.push(JSON.stringify(ctx.messages));
			return call("wrong", { action: "reply", thread: other.threads[1].id, version: 1, body: "Wrong" });
		},
		call("reply", { action: "reply", thread, version: 1, body: "I suggest a clearer label." }),
		call("resolve", { action: "resolve", thread, version: 2, resolved: true }),
		call("other-line", { action: "comment", side: "old", line: 1, endLine: 2, body: "Also check the old line." }),
		(ctx) => {
			observed.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	expect((await post({ ...send, threads: [{ id: thread, version: 9 }] })).status).toBe(409);
	expect((await post({ ...send, threads: [...send.threads, ...send.threads] })).status).toBe(400);
	const sent = await post(send);
	expect(sent.status, await sent.clone().text()).toBe(200);
	await vi.waitFor(
		async () => {
			expect(await host.runtime.isChannelRunning(chat.id)).toBe(false);
			expect(observed).toHaveLength(3);
		},
		{ timeout: 8000 },
	);
	expect(declared).toBe(true);
	expect(observed[0]).toContain("Please reconsider @not-sent.txt");
	expect(observed[0]).toContain("after\\\\nkept");
	expect(observed.join("\n")).not.toMatch(/Not for the agent|Unsaved reference text/);
	const result = await (await request(`${url}&id=${review}`)).json();
	expect(result.threads).toMatchObject([
		{
			id: thread,
			resolved: true,
			version: 3,
			posts: [{ body: "Please reconsider @not-sent.txt" }, { author: "agent", body: "I suggest a clearer label." }],
		},
		{ version: 1, posts: [{ body: "Not for the agent." }] },
		{
			anchor: { side: "old", line: 1, endLine: 2 },
			quote: "before\nkept",
			posts: [{ author: "agent", body: "Also check the old line." }],
		},
	]);
	expect((await post(send)).status).toBe(200);
	expect((await post({ ...send, threads: [{ id: thread, version: 3 }] })).status).toBe(409);
	expect((await host.runtime.getChannelDetail(chat.id))?.messages.filter((m) => m.role === "user")).toHaveLength(1);
	await post({ kind: "reply", thread, review, requestId: randomUUID(), body: "Private after delivery" });
	model.setResponses([
		call("list-again", { action: "list" }),
		call("stale", { action: "reply", thread, version: 4, body: "New" }),
		(ctx) => {
			observed.push(JSON.stringify(ctx.messages));
			return fauxAssistantMessage("Done");
		},
	]);
	await host.runtime.sendMessage(chat.id, { content: "Check again." });
	await vi.waitFor(
		async () => {
			expect(await host.runtime.isChannelRunning(chat.id)).toBe(false);
			expect(observed).toHaveLength(4);
		},
		{ timeout: 8000 },
	);
	expect(observed.at(-1)).not.toContain("Private after delivery");
	expect((await (await request(`${url}&id=${review}`)).json()).threads[0].posts).toHaveLength(3);
});

it("quotes consecutive visible lines on one side and binds the whole range to the retry", async () => {
	const { base, head, post, root, git } = await project();
	const range = comment(base, head, { anchor: { side: "new", line: 1, endLine: 2 } });
	const saved = await post(range);
	expect(saved.status).toBe(200);
	expect((await saved.json()).threads).toMatchObject([
		{ anchor: { side: "new", line: 1, endLine: 2 }, quote: "after\nkept" },
	]);
	expect((await (await post(range)).json()).threads).toHaveLength(1);
	expect((await post({ ...range, anchor: { side: "new", line: 1 } })).status).toBe(409);
	const prior = await post(comment(base, head, { anchor: { side: "old", line: 1, endLine: 2 } }));
	expect((await prior.json()).threads[1].quote).toBe("before\nkept");
	for (const [line, endLine] of [
		[2, 1],
		[2, 3],
	]) {
		expect((await post(comment(base, head, { anchor: { side: "old", line, endLine } }))).status).toBe(409);
	}
	const notes = join(root, "notes.txt");
	const gap = "same\n".repeat(12);
	await writeFile(notes, `a\n${gap}b\n`);
	git("commit", "-qam", "More context");
	const longBase = git("rev-parse", "HEAD");
	await writeFile(notes, `first\n${gap}last\n`);
	git("commit", "-qam", "Separate changes");
	const across = comment(longBase, git("rev-parse", "HEAD"), { anchor: { side: "new", line: 1, endLine: 14 } });
	expect((await post(across)).status).toBe(409);
});

it("suggests a moved range in a renamed file, checks its context and preserves the original patch", async () => {
	const { base, head, root, git, post, request, url } = await project();
	const path = "renamed.txt";
	const anchor = { side: "new", line: 1, endLine: 2 };
	const original = await (await post(comment(base, head, { anchor }))).json();
	const thread = original.threads[0].id;
	git("mv", "notes.txt", path);
	await writeFile(join(root, path), "prefix\n  after\n  kept\n");
	git("commit", "-am", "Indent and move");
	const next = git("rev-parse", "HEAD");
	const file = `${url}&base=${base}&head=${next}&file=${path}`;
	const target = await (await request(file)).json();
	const destination = { side: "new", line: 2, endLine: 3 };
	expect(target.threads).toEqual([]);
	expect(target.suggestions).toMatchObject([
		{
			review: original.id,
			thread,
			version: 1,
			path: "notes.txt",
			anchor,
			quote: "after\nkept",
			choices: [destination],
		},
	]);
	const move = {
		kind: "move",
		requestId: randomUUID(),
		review: original.id,
		thread,
		version: 1,
		path,
		selection: target.selection,
		anchor: destination,
	};
	for (const invalid of [{ line: 2 }, { line: 1, endLine: 2 }, { line: 2, endLine: 3, side: "old" }]) {
		expect((await post({ ...move, anchor: { side: "new", ...invalid } })).status).toBe(409);
	}
	const response = await post(move);
	expect(response.status).toBe(200);
	const moved = await response.json();
	expect(moved.id).toBe(target.id);
	expect(moved.threads).toMatchObject([
		{
			id: thread,
			version: 2,
			anchor: destination,
			quote: "  after\n  kept",
			posts: original.threads[0].posts,
			origin: {
				review: original.id,
				selection: original.selection,
				path: "notes.txt",
				anchor,
				quote: "after\nkept",
			},
		},
	]);
	expect((await (await post(move)).json()).threads).toEqual(moved.threads);
	expect((await post({ ...move, anchor: { ...destination, line: 1 } })).status).toBe(409);
	expect((await (await request(file)).json()).threads).toEqual(moved.threads);
	expect(await (await request(`${url}&id=${original.id}`)).json()).toMatchObject({
		patch: original.patch,
		selection: original.selection,
		moved: [{ thread, review: moved.id, anchor, quote: "after\nkept" }],
	});
	expect(git("status", "--porcelain")).toBe("");
});

it("offers only matching context on the same side and leaves duplicate ranges for the reviewer", async () => {
	const { root, request, url, post } = await project();
	const repo = url.replace("/reviews?", "?");
	async function refresh(text: string) {
		await writeFile(join(root, "draft.ts"), text);
		const { snapshot } = await (await request(repo)).json();
		return (await request(`${url}&snapshot=${snapshot}&file=draft.ts`)).json();
	}
	const block = "function value() {\n  const x = 3;\n  return x;\n}\n";
	const original = await refresh(block);
	const anchor = { side: "new", line: 2, endLine: 3 };
	const saved = await (
		await post({
			kind: "comment",
			requestId: randomUUID(),
			selection: original.selection,
			path: original.path,
			anchor,
			body: "Check x",
		})
	).json();
	for (const text of [
		"function value() {\n  return 3;\n}\n",
		"function other() {\n  const x = 3;\n  return x;\n// unrelated\n",
		"function value() {\n  const x = 3;\n\n  return x;\n}\n",
	])
		expect((await refresh(text)).suggestions).toEqual([]);
	const duplicate = await refresh(`// first\n${block}// second\n${block}`);
	const second = { side: "new", line: 8, endLine: 9 };
	expect(duplicate.suggestions).toMatchObject([
		{
			thread: saved.threads[0].id,
			choices: [{ side: "new", line: 3, endLine: 4 }, second],
		},
	]);
	expect(duplicate.threads).toEqual([]);
	const move = {
		kind: "move",
		requestId: randomUUID(),
		review: saved.id,
		thread: saved.threads[0].id,
		version: 1,
		selection: duplicate.selection,
		path: duplicate.path,
	};
	expect((await post(move)).status).toBe(400);
	expect((await (await request(`${url}&id=${saved.id}`)).json()).threads).toEqual(saved.threads);
	const chosen = await (await post({ ...move, anchor: second })).json();
	expect(chosen.threads).toMatchObject([{ anchor: second, version: 2, origin: { anchor, review: saved.id } }]);
	const third = await refresh(`// final\n// version\n${block}`);
	const next = {
		...move,
		requestId: randomUUID(),
		review: chosen.id,
		selection: third.selection,
		version: 2,
		anchor: { ...anchor, line: 4, endLine: 5 },
	};
	await writeFile(join(root, "draft.ts"), "deleted\n");
	expect((await post(next)).status).toBe(409);
	await writeFile(join(root, "draft.ts"), `// final\n// version\n${block}`);
	const result = await (await post(next)).json();
	expect(result.threads).toMatchObject([{ anchor: next.anchor, version: 3, origin: { anchor, review: saved.id } }]);
	expect((await (await request(`${url}&id=${saved.id}`)).json()).moved).toMatchObject([{ review: result.id }]);
});

it("rejects stale and cross-chat moves and requires a fresh agent grant at each location", async () => {
	const { host, request, url, base, head, post, chat, root, project: current, model, git } = await reviewChat();
	const saved = await (await post(comment(base, head))).json();
	const thread = saved.threads[0].id;
	const call = (id: string, review: string, version: number) =>
		fauxAssistantMessage(
			[fauxToolCall("git_review", { action: "reply", thread, version, review, body: id }, { id })],
			{ stopReason: "toolUse" },
		);
	const idle = () =>
		vi.waitFor(async () => expect(await host.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 8000 });
	const send = async (review: string, version: number) => {
		expect(
			(await post({ kind: "send", requestId: randomUUID(), review, threads: [{ id: thread, version }] })).status,
		).toBe(200);
		await idle();
	};
	model.setResponses([fauxAssistantMessage("Received.")]);
	await send(saved.id, 1);
	await writeFile(join(root, "notes.txt"), "intro\nafter\nkept\n");
	git("commit", "-am", "Move");
	const next = git("rev-parse", "HEAD");
	const target = await (await request(`${url}&base=${base}&head=${next}&file=notes.txt`)).json();
	const move = {
		kind: "move",
		requestId: randomUUID(),
		review: saved.id,
		thread,
		version: 1,
		selection: target.selection,
		path: saved.path,
		anchor: { side: "new", line: 2 },
	};
	const other = await host.runtime.createChannel({ agentId: current.id });
	const otherUrl = url.replace(chat.id, other.id);
	expect((await (await request(`${otherUrl}&base=${base}&head=${next}&file=notes.txt`)).json()).suggestions).toEqual(
		[],
	);
	expect((await request(otherUrl, { method: "POST", body: JSON.stringify(move) })).status).toBe(404);
	const receipt = await post({ ...move, version: 2 });
	expect(receipt.status).toBe(409);
	expect((await post(move)).status).toBe(200);
	const store = reviews(host.db.sqlite, { project: current.id, channel: chat.id, folder: root });
	await expect(
		store.act({ kind: "reply", review: saved.id, thread, requestId: randomUUID(), body: "Stale" }, { version: 1 }),
	).rejects.toMatchObject({ status: 404 });
	model.setResponses([call("previous", saved.id, 1), call("unshared", target.id, 2), fauxAssistantMessage("Done.")]);
	await host.runtime.sendMessage(chat.id, { content: "Check the previous patch." });
	await idle();
	expect((await store.open(target.id)).threads[0]?.version).toBe(2);
	const back = {
		...move,
		requestId: randomUUID(),
		review: target.id,
		selection: saved.selection,
		version: 2,
		anchor: saved.threads[0].anchor,
	};
	expect((await post(back)).status).toBe(200);
	model.setResponses([call("old-grant", saved.id, 3), fauxAssistantMessage("Done.")]);
	await host.runtime.sendMessage(chat.id, { content: "Check again." });
	await idle();
	expect((await store.open(saved.id)).threads[0]?.version).toBe(3);
	model.setResponses([call("reshared", saved.id, 3), fauxAssistantMessage("Done.")]);
	await send(saved.id, 3);
	expect((await store.open(saved.id)).threads[0]?.posts).toMatchObject([
		{ body: "Keep this wording?" },
		{ author: "agent", body: "reshared" },
	]);
});

it("follows unstaged edits through git mv without moving the discussion to the index", async () => {
	const { root, request, url, post, git, base, head } = await project();
	const status = async () => (await request(url.replace("/reviews?", "?"))).json();
	await writeFile(join(root, "notes.txt"), "local draft\nkept\n");
	const { snapshot } = await status();
	const saved = await (
		await post(comment(base, head, { selection: { kind: "working", staged: false, snapshot } }))
	).json();
	git("mv", "notes.txt", "renamed.txt");
	await writeFile(join(root, "renamed.txt"), "prefix\nlocal draft\nkept\n");
	const next = await status();
	const file = `${url}&snapshot=${next.snapshot}&file=renamed.txt`;
	const staged = await (await request(`${file}&staged=1`)).json();
	expect(staged.suggestions).toEqual([]);
	const working = await (await request(file)).json();
	expect(working.suggestions).toMatchObject([{ review: saved.id, choices: [{ side: "new", line: 2 }] }]);
	const move = {
		kind: "move",
		review: saved.id,
		thread: saved.threads[0].id,
		version: 1,
		requestId: randomUUID(),
		selection: working.selection,
		path: working.path,
		anchor: { side: "new", line: 2 },
	};
	expect((await post({ ...move, selection: staged.selection })).status).toBe(409);
	expect((await post(move)).status).toBe(200);
	expect(git("show", ":renamed.txt")).toBe("after\nkept");
});

it("leaves the discussion in place if the file changes after capture or Git renders a different patch", async () => {
	const { host, project: current, chat, root, git, post, base, head } = await project();
	const scope = { folder: root, project: current.id, channel: chat.id };
	const file = join(root, "notes.txt");
	const commands = revision.commands(root);
	const selection = async () => ({
		kind: "working" as const,
		staged: false,
		snapshot: (await commands.status()).snapshot,
	});
	await writeFile(file, "draft\nkept\n");
	const original = await (await post(comment(base, head, { selection: await selection() }))).json();
	const next = "prefix\ndraft\nkept\n";
	await writeFile(file, next);
	const target = await selection();
	const move = {
		kind: "move",
		review: original.id,
		thread: original.threads[0].id,
		version: 1,
		requestId: randomUUID(),
		selection: target,
		path: "notes.txt",
		anchor: { side: "new", line: 2 },
	} as const;
	const spy = vi.spyOn(revision, "commands").mockReturnValueOnce({
		...commands,
		diff: async (...args) => {
			const patch = await commands.diff(...args);
			await writeFile(file, "third draft\n");
			return patch;
		},
	});
	const store = reviews(host.db.sqlite, scope);
	spy.mockRestore();
	await expect(store.act(move)).rejects.toThrow("Revision changed");
	await writeFile(file, next);
	expect(await selection()).toEqual(target);
	expect((await post(comment(base, head, { selection: target }))).status).toBe(200);
	git("config", "diff.context", "0");
	const refused = await post(move);
	expect(refused.status).toBe(409);
	expect((await refused.json()).error).toMatch(/Patch changed/);
	git("config", "--unset", "diff.context");
	expect((await post(move)).status).toBe(200);
});
