import assert from "node:assert/strict";
import { AssistantEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, getCurrentTools } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkBranches(page, server, model) {
	const { id } = await server.runtime.createChannel({
		agentId: "agent-tome",
		readOnly: true,
		approvalMode: "ask_always",
	});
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
		assert.equal(offered.at(-1).includes("write"), false);
		return current;
	};
	await result("Original result");
	const edit = async (text) => {
		await button("Edit and fork").last().click();
		await page.getByLabel("Edited message").fill(text);
		await button("Send as new branch").click();
	};
	await edit("Inspect a revised draft");
	const revised = await result("Revised result");
	assert.notEqual(revised, id);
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

	const notice = await server.runtime.createChannel({ agentId: "agent-tome" });
	await server.runtime.store.appendEntries(conversationId(notice.runtimeConversationId), [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Your report is ready")] },
	]);
	await visitPage(page, `${server.url}/channel/${notice.id}`);
	await button("Regenerate").click();
	await page.getByText("This conversation has no earlier request to retry.").waitFor();
	assert.equal(new URL(page.url()).pathname, `/channel/${notice.id}`);
	assert.deepEqual(await history(notice.id), ["Your report is ready"]);
}
