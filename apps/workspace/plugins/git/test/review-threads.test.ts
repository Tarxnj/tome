import { fauxProvider, fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { reviews } from "../server/reviews.js";
import * as revision from "../server/revision.js";
import { project, comment } from "./review-project.js";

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
	const earlier = { review: saved.id, thread: saved.threads[0].id, body: "Check x", side: "new" };
	const movedContext = await refresh("updated\nother\n  const x = 3;\n  return x;\n// different\n");
	expect(movedContext.markers).toEqual([{ ...earlier, line: 4 }]);
	expect(movedContext.suggestions).toEqual([]);
	const partial = await refresh("function other() {\n  const x = 9;\n  return x;\n}\n");
	expect(partial.markers).toEqual([{ ...earlier, line: 3 }]);
	expect(partial.suggestions).toEqual([]);
	const indented = await refresh("function value() {\n const x = 3;\n return x;\n}\n");
	expect(indented.markers).toEqual([]);
	expect(indented.suggestions).toHaveLength(1);
	const duplicate = await refresh(`// first\n${block}// second\n${block}`);
	expect(duplicate.markers).toEqual([{ ...earlier, line: 4 }]);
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
