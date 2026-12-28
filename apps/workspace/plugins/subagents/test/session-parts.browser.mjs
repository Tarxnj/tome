import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";
import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

function contribution(label) {
	return `export default ({ React }) => ({parts:[
  {slot:"Subagents",render({channelId,runs,openThread}) {
    return React.createElement("button",{type:"button","data-subagent-part":"${label}",
      "data-channel":channelId,disabled:!openThread||!runs.length,
      onClick:()=>openThread(runs[0].childChannelId)},"${label} open assignment");
  }},
  {slot:"Queue",render({channelId,delivery,status,message}) {
    return React.createElement("span",{"data-queue-part":"${label}","data-channel":channelId,
      "data-content":"nonce" in message?message.body:message.content,
      "data-delivery":delivery,"data-status":status},"${label} "+status+" "+delivery);
  }}
]});`;
}

export async function checkSessionParts({ page, server, faux }) {
	const parent = await server.runtime.createChannel({ agentId: "agent-tome", opening: "Review a draft" });
	const child = await server.runtime.createChannel({
		agentId: "agent-tome",
		parentChannelId: parent.id,
		startedBy: "subagent",
	});
	await server.db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: "agent-tome",
		targetAgentId: "agent-tome",
		kind: "subagent",
		role: "Reviewer",
		task: "Review the draft",
		readOnly: true,
	});
	const visit = (path) => visitPage(page, server.url + path);
	await visit("/settings/extensions");
	const { install } = workspaceModules(page);
	for (const label of ["Bravo", "Alpha"]) await install(label.toLowerCase(), contribution(label));
	await visit(`/channel/${parent.id}`);
	await page.getByRole("button", { name: /^Subagents \d+$/ }).click();
	const panel = page.getByRole("region", { name: "Subagent threads", exact: true });
	await panel.locator("[data-subagent-part]").nth(1).waitFor();
	assert.deepEqual(await panel.locator("[data-subagent-part]").allTextContents(), [
		"Alpha open assignment",
		"Bravo open assignment",
	]);
	assert.deepEqual(
		await panel.locator("[data-subagent-part]").evaluateAll((nodes) => nodes.map((n) => n.dataset.channel)),
		[parent.id, parent.id],
	);
	await page.setViewportSize({ width: 320, height: 720 });
	assert.ok(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth));
	await panel.getByRole("button", { name: "Alpha open assignment", exact: true }).click();
	await page.waitForURL(`**/channel/${child.id}`);
	await page.getByRole("button", { name: "Back to parent conversation" }).waitFor();
	await page.setViewportSize({ width: 320, height: 720 });
	const gate = Promise.withResolvers();
	try {
		faux.setResponses([
			async () => {
				await gate.promise;
				return fauxAssistantMessage("Review complete.");
			},
		]);
		await server.runtime.sendMessage(child.id, { content: "Review the draft." });
		await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
		await server.runtime.sendMessage(child.id, { content: "Then check references.", delivery: "followUp" });
		await server.runtime.sendMessage(child.id, { content: "Keep quotations exact.", delivery: "steer" });
		const waiting = page.getByRole("region", { name: "Waiting messages", exact: true });
		const follow = waiting.locator("li").filter({ hasText: "Then check references." });
		await follow.locator("summary").click();
		assert.deepEqual(await follow.locator("[data-queue-part]").allTextContents(), [
			"Alpha queued followUp",
			"Bravo queued followUp",
		]);
		assert.deepEqual(
			await follow.locator("[data-queue-part]").evaluateAll((nodes) => nodes.map((n) => n.dataset.channel)),
			[child.id, child.id],
		);
		assert.deepEqual(
			await follow.locator("[data-queue-part]").evaluateAll((nodes) => nodes.map((n) => n.dataset.content)),
			["Then check references.", "Then check references."],
		);
		await follow.getByRole("button", { name: "Cancel", exact: true }).click();
		await follow.waitFor({ state: "hidden" });
		const steer = waiting.locator("li").filter({ hasText: "Keep quotations exact." });
		await steer.locator("summary").click();
		assert.deepEqual(await steer.locator("[data-queue-part]").allTextContents(), [
			"Alpha queued steer",
			"Bravo queued steer",
		]);
		await steer.getByRole("button", { name: "Edit", exact: true }).click();
		await waiting.waitFor({ state: "hidden" });
		const input = page.getByLabel("Message", { exact: true });
		assert.equal(await input.inputValue(), "Keep quotations exact.");
		await input.press("Enter");
		await waiting.getByText("Keep quotations exact.", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Stop", exact: true }).click();
		const unsent = page.getByRole("region", { name: "Unsent messages", exact: true });
		await unsent.getByText("Not sent", { exact: true }).waitFor();
		await unsent.locator("summary").click();
		assert.deepEqual(await unsent.locator("[data-queue-part]").allTextContents(), [
			"Alpha unanswered steer",
			"Bravo unanswered steer",
		]);
		await unsent.getByRole("button", { name: "Add to draft", exact: true }).waitFor();
		assert.ok(await unsent.evaluate((node) => node.scrollWidth <= node.clientWidth));
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	} finally {
		gate.resolve();
	}
	await visit("/settings/extensions");
	await page.getByRole("checkbox", { name: "Enable alpha.mjs" }).uncheck();
	await visit(`/channel/${child.id}`);
	const unsent = page.getByRole("region", { name: "Unsent messages", exact: true });
	await unsent.getByText("Not sent", { exact: true }).waitFor();
	await unsent.locator("[data-queue-part]").waitFor({ state: "attached" });
	assert.deepEqual(await unsent.locator("[data-queue-part]").allTextContents(), ["Bravo unanswered steer"]);
	const empty = await server.runtime.createChannel({ agentId: "agent-tome" });
	await visit(`/channel/${empty.id}`);
	await page.getByRole("button", { name: "Conversation details" }).click();
	await page
		.getByRole("dialog", { name: "Conversation details" })
		.getByRole("button", { name: "Show subagents", exact: true })
		.click();
	await page.getByText("Ask in chat to delegate", { exact: false }).waitFor();
	const emptyControl = page.getByRole("button", { name: "Bravo open assignment", exact: true });
	await emptyControl.waitFor();
	assert.equal(await emptyControl.isDisabled(), true);
	assert.equal(await emptyControl.getAttribute("data-channel"), empty.id);
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
