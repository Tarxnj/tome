import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile, readFile, unlink, mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import { createTomeServer } from "../../../src/http/http-server.js";

async function project() {
	const { host, request, dispose } = await createTestHost();
	onTestFinished(dispose);
	const project = await host.db.createProject({ name: "Review", projectMachine: "" });
	const chat = await host.runtime.createChannel({ agentId: project.id });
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
	await writeFile(join(project.workspaceDir, "notes.txt"), "after restart\n");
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
		const { snapshot } = await (await request(`/api/projects/${current.id}/git?channel=${chat.id}`)).json();
		const index = await readFile(join(root, ".git", "index"));
		const executableDir = await mkdtemp(join(tmpdir(), "review-git-"));
		onTestFinished(() => rm(executableDir, { recursive: true, force: true }));
		await writeFile(
			join(executableDir, "git"),
			`#!${process.execPath}
const {spawnSync}=require("node:child_process");
const args=process.argv.slice(2);
const result=spawnSync("git",args,{encoding:"utf8",env:{...process.env,PATH:${JSON.stringify(process.env.PATH)}}});
if(args.includes("--src-prefix=a/")) require("node:fs").writeFileSync("notes.txt","changed during capture\\n");
process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
process.exit(result.status ?? 1);
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", executableDir);
		try {
			const response = await post(comment(base, head, { selection: { kind: "working", snapshot, staged: false } }));
			expect(response.status).toBe(409);
			expect((await response.json()).error).toMatch(/Revision changed/);
		} finally {
			vi.unstubAllEnvs();
		}
		expect(await (await request(url)).json()).toEqual([]);
		expect(await readFile(join(root, ".git", "index"))).toEqual(index);
	},
);
