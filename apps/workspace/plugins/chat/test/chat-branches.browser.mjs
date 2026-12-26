import assert from "node:assert/strict";
import { AssistantEntry, CompactionEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, getCurrentTools } from "@tome/ai";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

async function checkQuoteSelection(page) {
	const draft = page.getByLabel("Message", { exact: true });
	const action = page.getByRole("button", { name: "Quote selection", exact: true });
	const choose = async (root, text) =>
		root.evaluate((el, piece) => {
			const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			while (node.nextNode()) {
				const index = node.currentNode.textContent.indexOf(piece);
				if (index < 0) continue;
				const range = new Range();
				range.setStart(node.currentNode, index);
				range.setEnd(node.currentNode, index + piece.length);
				getSelection().removeAllRanges();
				getSelection().addRange(range);
				return;
			}
			throw new Error(`Missing text: ${piece}`);
		}, text);
	await draft.fill("Please check");
	const reply = page.locator("[data-reply-prose]").last();
	await choose(reply, "result");
	await action.waitFor({ timeout: 3400 });
	await page.keyboard.press("Escape");
	await action.waitFor({ state: "hidden" });
	assert.equal(await draft.inputValue(), "Please check");
	await choose(reply, "Original");
	await action.click();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Message");
	assert.equal(await draft.inputValue(), "Please check\n\n> Original\n\n");
	await choose(page.locator('[data-chat-message="user"]').first(), "the draft");
	await action.waitFor();
	await page.keyboard.press("Alt+q");
	await action.waitFor({ state: "hidden" });
	assert.equal(await draft.inputValue(), "Please check\n\n> Original\n\n> the draft\n\n");
	await draft.fill("");
}

export async function checkBranches(page, server, model) {
	const options = {
		agentId: "agent-tome",
		readOnly: true,
		allowedTools: ["read"],
		approvalMode: "ask_always",
	};
	const { id } = await server.runtime.createChannel(options);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const offered = [];
	model.setResponses(
		["Original result", "Revised result", "New result", "Second result", "Branched follow-up", "New title"].map(
			(reply) => (ctx) => {
				offered.push(getCurrentTools(ctx.messages).map((tool) => tool.name));
				return fauxAssistantMessage(reply);
			},
		),
	);
	await server.runtime.sendMessage(id, { content: "Inspect the draft" });
	await visitPage(page, `${server.url}/channel/${id}`);
	const result = async (text) => {
		await page.getByText(text, { exact: true }).first().waitFor({ timeout: 6000 });
		await button("Regenerate").last().waitFor();
		const current = new URL(page.url()).pathname.split("/").at(-1);
		const detail = await server.runtime.getChannelDetail(current);
		assert.equal(detail.readOnly, true, "A branch must retain read-only access");
		assert.equal(detail.channel.approvalMode, "ask_always");
		assert.deepEqual(offered.at(-1), ["read"], "A branch must keep the original tool restrictions");
		return current;
	};
	await result("Original result");
	await checkQuoteSelection(page);
	const edit = async (text) => {
		await button("Edit and fork").last().click();
		await page.getByLabel("Edited message").fill(text);
		await button("Send as new branch").click();
	};
	await edit("Inspect a revised draft");
	const revised = await result("Revised result");
	assert.notEqual(revised, id);
	assert.equal((await server.runtime.getChannelDetail(revised)).channel.parentChannelId, id);
	await button("Regenerate").last().click();
	assert.notEqual(await result("New result"), revised);
	await server.runtime.sendMessage(id, { content: "Check the title" });
	await visitPage(page, `${server.url}/channel/${id}`);
	await result("Second result");
	await edit("Check the subtitle");
	const branch = await result("Branched follow-up");
	const history = async (chat) =>
		(await server.runtime.getChannelDetail(chat)).messages.map((message) => message.content);
	assert.deepEqual(await history(id), ["Inspect the draft", "Original result", "Check the title", "Second result"]);
	assert.deepEqual(await history(branch), [
		"Inspect the draft",
		"Original result",
		"Check the subtitle",
		"Branched follow-up",
	]);

	const { channel } = await server.runtime.getChannelDetail(id);
	await server.runtime.store.appendEntries(
		conversationId(channel.runtimeConversationId),
		Array.from({ length: 81 }, (_, i) => ({
			kind: AssistantEntry.kind,
			model: [fauxAssistantMessage(`Version ${i}`)],
		})),
	);
	await visitPage(page, `${server.url}/channel/${id}`);
	await result("Version 80");
	assert.equal(await page.getByText("Check the title", { exact: true }).count(), 0);
	await button("Regenerate").last().click();
	const regenerated = await result("New title");
	assert.deepEqual(await history(regenerated), [
		"Inspect the draft",
		"Original result",
		"Check the title",
		"New title",
	]);
	assert.equal((await history(id)).at(-1), "Version 80");

	const turns = [
		{ role: "user", content: "Check the draft" },
		{ role: "assistant", content: "The date changed." },
		{ role: "user", content: "Keep Friday" },
	].map((turn) => ({ ...turn, createdAt: new Date().toISOString() }));
	const imported = await server.runtime.createChannel({
		...options,
		history: { key: "import-draft", text: "Quoted context: Keep Friday", turns },
	});
	const contexts = [];
	model.setResponses(
		["Original date", "Edited date", "Regenerated date"].map((answer) => (ctx) => {
			offered.push(getCurrentTools(ctx.messages).map((tool) => tool.name));
			contexts.push(ctx.messages.filter((message) => message.role === "user"));
			return fauxAssistantMessage(answer);
		}),
	);
	await server.runtime.sendMessage(imported.id, { content: "Check again" });
	await visitPage(page, `${server.url}/channel/${imported.id}`);
	await result("Original date");
	const edits = await button("Edit and fork").count();
	const regenerations = await button("Regenerate").count();
	const forks = await button("Fork here").count();
	await edit("Check this week");
	const edited = await result("Edited date");
	await button("Regenerate").last().click();
	const retried = await result("Regenerated date");
	const prefix = turns.map((turn) => turn.content);
	assert.deepEqual(await history(edited), [...prefix, "Check this week", "Edited date"]);
	assert.deepEqual(await history(retried), [...prefix, "Check this week", "Regenerated date"]);
	assert.deepEqual(await history(imported.id), [...prefix, "Check again", "Original date"]);
	assert.equal(contexts.length, 3);
	for (const [quoted] of contexts) assert.equal(quoted?.content, "Quoted context: Keep Friday");
	assert.deepEqual({ edits, regenerations, forks }, { edits: 1, regenerations: 1, forks: 3 });

	const checkNotice = async (chat, earlier) => {
		const [head] = await server.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
			{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Your report is ready")] },
		]);
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await button("Regenerate").click();
		await page.getByText("This conversation has no earlier request to retry.").waitFor();
		assert.equal(new URL(page.url()).pathname, `/channel/${chat.id}`);
		assert.deepEqual(await history(chat.id), [...earlier, "Your report is ready"]);
		return head;
	};
	const fork = page.waitForResponse(`${server.url}/api/channels/${retried}/fork`);
	await button("Fork here").first().click();
	const transferred = await (await fork).json();
	await page.waitForURL(`${server.url}/channel/${transferred.id}`);
	await checkNotice(transferred, prefix);

	const notice = await server.runtime.createChannel({ agentId: "agent-tome" });
	const head = await checkNotice(notice, []);
	await server.runtime.store.appendEntries(conversationId(notice.runtimeConversationId), [
		{
			kind: CompactionEntry.kind,
			head: head.id,
			model: [{ role: "user", content: "Keep the final report.", timestamp: 102 }],
			data: { reason: "manual" },
		},
	]);
	await visitPage(page, `${server.url}/channel/${notice.id}`);
	await page.getByText("Context compacted").click();
	await page.getByText("Keep the final report.").waitFor();
}

export async function checkForkIntent(page, server, model) {
	await checkDelayedFork(page, server, model, "search");
	await checkDelayedFork(page, server, model, "projects");
}

async function checkDelayedFork(page, server, model, destination) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	model.setResponses([fauxAssistantMessage("Choose a priority.")]);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	await button("Help me plan my priorities for today").click();
	const replyActions = page.locator("[data-reply-actions]");
	if (page.viewportSize().width < 768) await replyActions.getByRole("button", { name: "Message actions" }).click();
	const fork = replyActions.getByRole("button", { name: "Fork here", exact: true });
	const url = `${server.url}/api/channels/${chat.id}/fork`;
	const resume = Promise.withResolvers();
	const pause = async (route) => {
		await resume.promise;
		await route.continue();
	};
	await page.route(url, pause);
	try {
		const original = page.waitForRequest(url);
		await expectActionFailure(page, fork, url, "The branch could not be created.");
		const request = page.waitForRequest(url);
		const reply = page.waitForResponse(url);
		await fork.click();
		const body = (await request).postDataJSON();
		assert.ok(Number.isInteger(body.atEntryId) && body.requestId);
		assert.deepEqual(body, (await original).postDataJSON());
		if (destination === "search") {
			await page.keyboard.press("Control+k");
			const palette = page.getByRole("dialog", { name: "Command palette" });
			await palette.getByRole("combobox").fill("Choose a priority");
			await palette.getByRole("option", { name: /Choose a priority/ }).click();
			await page.getByRole("region", { name: "Search match" }).waitFor();
			await page.waitForURL(`${server.url}/channel/${chat.id}#entry-${body.atEntryId}`);
		} else {
			if (page.viewportSize().width < 768) await button("Open navigation").click();
			await button("Projects").click();
			await page.waitForURL(`${server.url}/projects`);
		}
		const selected = page.url();
		const refreshed = page.waitForResponse(`${server.url}/api/bootstrap`);
		resume.resolve();
		const created = await (await reply).json();
		assert.ok(created.id && created.id !== chat.id);
		await (await refreshed).finished();
		if (destination === "projects") await button("New project").waitFor();
		else {
			if (page.viewportSize().width < 768) await button("Open navigation").click();
			await page.getByTitle(created.summary, { exact: true }).waitFor();
		}
		assert.equal(page.url(), selected, "A delayed branch must not replace the current page.");
	} finally {
		resume.resolve();
		await page.unroute(url, pause);
	}
}

export async function checkReadOnlyCommand(page, server) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", readOnly: true });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	const note = page.getByText("Read-only chat", { exact: true });
	await note.waitFor();
	await input.fill("/new");
	const created = page.waitForResponse((r) => r.url() === `${server.url}/api/channels` && r.ok());
	await input.press("Enter");
	const { channel } = await (await created).json();
	await page.waitForURL(`${server.url}/channel/${channel.id}`);
	assert.equal(
		(await server.runtime.getChannelDetail(channel.id)).readOnly,
		true,
		"A new chat from a read-only conversation keeps the restriction",
	);
	await note.waitFor();
}
