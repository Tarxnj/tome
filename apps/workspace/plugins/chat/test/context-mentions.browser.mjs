import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";
import { Type } from "typebox";
import { conversationId, defineTool, UserEntry } from "@tome/agent";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkContextMentions({ server, page, faux }) {
	const { db, runtime } = server;
	const agentId = "agent-tome";
	const earlier = await runtime.createChannel({ agentId });
	await runtime.store.appendEntries(conversationId(earlier.runtimeConversationId), [
		{ kind: UserEntry.kind, timestamp: 1, data: { displayText: "Purple margins and a white footer." } },
	]);
	await db.updateChannel(earlier.id, { summary: "Brand rules" });
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const folder = join((await db.getAgent(agentId)).workspaceDir, ".tome", "prompts");
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "draft.md"), "Use {{*}} to critique the site.");
	await writeFile(join(folder, "compare.md"), "Weigh {{2}} against {{1}}.");
	await page.setViewportSize({ width: 360, height: 760 });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	const attach = async (text) => {
		await input.fill(text);
		await page.getByRole("option", { name: /Brand rules/ }).click();
		await detach.waitFor();
	};
	const detach = page.getByRole("button", { name: "Detach context for Brand rules" });
	await attach("Look at @brand");
	await input.fill("Changed Brand rules (chat) ");
	await detach.waitFor();
	await visitPage(page);
	await detach.waitFor();
	await detach.click();
	assert.equal(await input.inputValue(), "Changed Brand rules (chat) ");
	await attach("Hello @brand");
	await input.fill("Hello Brand edits (chat)");
	assert.equal(await detach.count(), 0);
	await attach("/compare @brand");
	await input.press("End");
	await input.pressSequentially("design");
	await page.getByText("Prompt preview", { exact: true }).click();
	await page.getByText("Weigh design against Brand rules (chat).", { exact: true }).waitFor();
	await detach.click();
	await attach("/draft Check @brand");
	await page.getByText("Prompt preview", { exact: true }).waitFor();
	await db.updateChannel(earlier.id, { summary: "New branding" });
	const start = () =>
		page.waitForResponse((res) => res.url().endsWith("/messages") && res.request().method() === "POST");
	const rejected = start();
	await input.press("Enter");
	assert.equal((await rejected).status(), 409);
	await page.getByText(/was renamed/).waitFor();
	await detach.waitFor();
	await db.updateChannel(earlier.id, { summary: "Brand rules" });
	let prompt;
	faux.setResponses([
		(ctx) => {
			prompt = JSON.stringify(ctx.messages.at(-1));
			return fauxAssistantMessage("Design checked.");
		},
	]);
	const accepted = start();
	await input.press("Enter");
	const response = await accepted;
	assert.equal(response.status(), 200);
	const request = response.request().postDataJSON();
	assert.deepEqual(request.mentions, [{ id: earlier.id, name: "Brand rules", kind: "Chat", start: 6 }]);
	await page.getByText("Design checked.", { exact: true }).waitFor();
	assert.match(prompt, /Purple margins/);
	assert.match(prompt, /Use Check Brand rules \(chat\) to critique the site/);
	await page.getByText("Attached context · Brand rules").waitFor();
	assert.equal(await detach.count(), 0);

	const other = await runtime.createChannel({ agentId });
	await db.updateChannel(earlier.id, { opening: "Annual report" });
	await db.updateChannel(other.id, { summary: "Brand rules", opening: "Spring posters" });
	await visitPage(page);
	await input.fill("Look at @brand");
	const options = page.getByRole("option", { name: /Brand rules/ });
	await options.first().waitFor();
	assert.equal(await options.count(), 2);
	await page.getByRole("option", { name: /Brand rules.*Annual report/ }).click();
	await detach.waitFor();
	assert.equal((await input.inputValue()).trim(), "Look at Brand rules (chat)");
	// Add the second chat before the first, even though both have the same title.
	await input.evaluate((node) => node.setSelectionRange(4, 4));
	await input.pressSequentially(" @brand");
	await page.getByRole("option", { name: /Brand rules.*Spring posters/ }).click();
	const combined = "Look Brand rules (chat) at Brand rules (chat)";
	assert.equal((await input.inputValue()).trim(), combined);
	faux.setResponses([fauxAssistantMessage("Found it.")]);
	const selected = start();
	await input.press("Enter");
	const sent = await selected;
	assert.equal(sent.status(), 200);
	assert.deepEqual(
		sent
			.request()
			.postDataJSON()
			.mentions.map(({ id, start }) => [id, start]),
		[
			[other.id, combined.indexOf("Brand rules")],
			[earlier.id, combined.lastIndexOf("Brand rules")],
		],
	);
	await page.getByText("Found it.", { exact: true }).waitFor();
	await checkExtensionContext({ server, page, faux });
}

async function checkExtensionContext({ server, page, faux }) {
	const { db, runtime } = server;
	const tool = "read_mockups";
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBZYAAAAASUVORK5CYII=";
	const record = { id: "mockup", name: "Site colors", revision: "draft", includesImage: true };
	let reads = 0;
	runtime.reloadExtensions([
		{
			name: "design",
			tools: [
				defineTool({
					name: tool,
					description: "Read mockups.",
					parameters: Type.Object({}),
					execute: async () => ({ output: [] }),
				}),
			],
			contextSource: {
				tool,
				list: () => [record, { ...record, id: "second" }],
				read: () => {
					reads++;
					return {
						...record,
						text: "Teal navigation bar.",
						image: { mimeType: "image/png", data: Buffer.from(png, "base64") },
					};
				},
			},
		},
	]);
	const agentId = "agent-tome";
	await db.updateAgent(agentId, { enabledTools: [tool] });
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	const detach = page.getByRole("button", { name: "Detach context for Site colors" });
	const select = async () => {
		await input.fill("Check @colors");
		const choices = page.getByRole("option", { name: /Site colors.*design.*Text and image/ });
		await choices.first().waitFor();
		assert.equal(await choices.count(), 2);
		await page.getByRole("option", { name: /Site colors.*design.*mockup.*Text and image/ }).click();
		await detach.waitFor();
		assert.equal((await input.inputValue()).trim(), "Check Site colors (design)");
	};
	const send = async () => {
		const result = page.waitForResponse(
			(res) => res.url().endsWith("/messages") && res.request().method() === "POST",
		);
		await input.press("Enter");
		return result;
	};
	await select();
	await visitPage(page);
	await detach.waitFor();
	await page.getByText("Text and image", { exact: true }).waitFor();
	record.revision = "approved";
	assert.equal((await send()).status(), 409);
	await page.getByText(/changed.*select it again/).waitFor();
	assert.equal(reads, 0);
	await detach.click();
	let plain;
	faux.setResponses([
		(ctx) => {
			plain = ctx.messages.at(-1).content;
			return fauxAssistantMessage("Plain label received.");
		},
	]);
	assert.equal((await send()).status(), 200);
	await page.getByText("Plain label received.", { exact: true }).waitFor();
	assert.equal(plain, "Check Site colors (design)");
	assert.equal(reads, 0);
	await select();
	record.revision = "published";
	assert.equal((await send()).status(), 409);
	await page.getByText(/changed.*select it again/).waitFor();
	await detach.click();
	await select();
	let sent;
	faux.setResponses([
		(ctx) => {
			sent = ctx.messages.at(-1).content;
			return fauxAssistantMessage("Mockup checked.");
		},
	]);
	const result = await send();
	assert.equal(result.status(), 200);
	const request = result.request().postDataJSON();
	assert.equal(request.mentions[0].source, "design");
	assert.equal(request.mentions[0].id, "mockup");
	assert.doesNotMatch(JSON.stringify(request), /iVBOR|Teal navigation|published/);
	await page.getByText("Mockup checked.", { exact: true }).waitFor();
	assert.equal(reads, 1);
	assert.match(sent[0].text, /Teal navigation bar/);
	assert.deepEqual(sent[1], { type: "image", mimeType: "image/png", data: png });
	await page.getByText("Attached context · Site colors").waitFor();
	assert.equal(await page.getByText(/Teal navigation bar/).count(), 0);
}
