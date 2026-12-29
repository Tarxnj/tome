import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkPromptTemplates({ server, page, faux }) {
	const project = await server.db.createProject({ name: "Journal", projectMachine: "" });
	const directory = join(project.workspaceDir, ".tome", "prompts");
	await mkdir(directory, { recursive: true });
	const file = join(directory, "briefing.md");
	await writeFile(file, "Check {{1}} for {{audience|editors}}.");
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const input = page.getByLabel("Message", { exact: true });
	const preview = page.getByText("Prompt preview", { exact: true });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await input.fill("/briefing");
	await page.getByRole("option", { name: /briefing/ }).click();
	await page.getByText("Supply the prompt parameter 1.").waitFor();
	await input.fill("/status");
	await page.getByRole("button", { name: "Send message", exact: true }).click();
	const status = page.getByRole("dialog", { name: "Conversation details", exact: true });
	await status.waitFor();
	await page.keyboard.press("Escape");
	await status.waitFor({ state: "hidden" });
	await page.getByText("Supply the prompt parameter 1.").waitFor();
	await input.fill('draft @"release plan.md"');
	await page.getByText(/This template omits.*release plan.md/).waitFor();
	assert.ok(await page.getByRole("button", { name: "Send message", exact: true }).isDisabled());
	const args = '"spring news" audience=O\'Neil';
	await input.fill(args);
	await preview.click();
	await page.getByText("Check spring news for O'Neil.", { exact: true }).waitFor();
	const catalog = "**/api/skills/templates/**";
	await page.route(catalog, (route) => route.fulfill({ status: 503, json: { error: "Template catalog offline" } }));
	const unavailable = page.waitForResponse(catalog);
	await visitPage(page);
	assert.equal((await unavailable).status(), 503);
	await input.waitFor();
	assert.equal(await input.inputValue(), args);
	assert.ok(await page.getByRole("button", { name: "Send message", exact: true }).isDisabled());
	await input.press("Enter");
	await page.getByRole("button", { name: "Remove skill" }).waitFor();
	await page.getByText("Could not load project prompts.", { exact: true }).waitFor();
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
	await page.unroute(catalog);
	await page.getByRole("button", { name: "Try again", exact: true }).click();
	await preview.click();
	await page.getByText("Check spring news for O'Neil.", { exact: true }).waitFor();

	await writeFile(file, "Recheck {{1}} for {{audience|editors}}.");
	const refused = page.waitForResponse((res) => res.url().endsWith("/messages") && res.request().method() === "POST");
	await input.press("Enter");
	assert.equal((await refused).status(), 409);
	await page.getByText(/This template changed/).waitFor();
	assert.equal(await input.inputValue(), args);
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
	await page.getByRole("button", { name: "Remove skill" }).click();
	await input.fill(`/briefing ${args}`);
	await preview.waitFor();
	if (!(await page.getByText("Recheck spring news for O'Neil.").isVisible())) await preview.click();
	await page.getByText("Recheck spring news for O'Neil.", { exact: true }).waitFor();
	let prompt;
	faux.setResponses([
		(ctx) => {
			prompt = JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Briefing ready.");
		},
	]);
	await input.press("Enter");
	await page.getByText("Briefing ready.", { exact: true }).waitFor();
	assert.match(prompt, /Recheck spring news for O'Neil\./);
	await visitPage(page);
	await page.getByText("Sent prompt", { exact: true }).click();
	await page.getByText("Recheck spring news for O'Neil.", { exact: true }).waitFor();
}
