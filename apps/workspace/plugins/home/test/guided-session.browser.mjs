import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkGuidedSession({ server, page, faux }) {
	const { db } = server;
	const button = (name) => page.getByRole("button", { name, exact: true });
	const guide = page.getByRole("region", { name: "Guided session" });
	const input = page.getByLabel("Message", { exact: true });
	const start = async () => {
		await visitPage(page, `${server.url}/onboarding`);
		await button("Start guided session").click();
		await guide.getByText("Send your first message").waitFor();
	};
	const settings = await db.getSettings();
	await visitPage(page, `${server.url}/settings`);
	await page.getByText("Guided session", { exact: true }).last().click();
	await button("Start guided session").click();
	await guide.getByText("Send your first message").waitFor();
	await input.fill("Save this draft");
	await button("End guide").click();
	assert.equal(await input.inputValue(), "Save this draft");
	assert.deepEqual(await db.getSettings(), settings);
	const profile = await db.getAgent("agent-tome");
	await db.skills.create({
		slug: "travel",
		title: "Travel",
		summary: "",
		instructions: "Plan a simple trip.",
		agentIds: [profile.id],
	});
	await db.updateAgent(profile.id, { enabledTools: ["read"], toolPolicy: "ask_always" });
	await start();
	await guide.getByText("Review setup", { exact: true }).click({ timeout: 3000 });
	await guide.getByText(profile.workspaceDir, { exact: true }).waitFor();
	await guide.getByText("read", { exact: true }).waitFor();
	await guide.getByText("/travel", { exact: true }).waitFor();
	await guide.getByText("Ask each time", { exact: true }).waitFor();
	await guide.getByText("This computer", { exact: true }).waitFor();
	await button("Insert example").click();
	assert.match(await input.inputValue(), /without creating files/);
	assert.deepEqual((await db.getAgent(profile.id)).enabledTools, ["read"]);
	assert.equal((await server.runtime.listChannels()).length, 0);
	faux.setResponses([fauxAssistantMessage("Bring your passport, charger and travel tickets.")]);
	await page.route("**/api/session-guide?*", (route) => route.fulfill({ status: 503, json: { error: "busy" } }), {
		times: 1,
	});
	await input.press("Enter");
	await page.getByText("Bring your passport, charger and travel tickets.").waitFor();
	await guide.getByText("Review the reply").waitFor();
	const localOnly = guide.getByText("Guide changes are saved on this device only.");
	await localOnly.waitFor();
	const write = page.waitForResponse("**/api/session-guide?*");
	await guide.getByRole("button", { name: "Continue" }).click();
	await guide.getByText("Find this chat again").waitFor();
	assert.deepEqual(await (await write).json(), { progress: null });
	assert.equal(await localOnly.count(), 1);
	await button("Back to home").click();
	await button("Reopen chat").click();
	await guide.getByRole("button", { name: "Pair a phone" }).click();
	await page.waitForURL(`${server.url}/settings/devices`);
	assert.equal(await guide.count(), 0);
	await db.updateAgent(profile.id, { enabledTools: profile.enabledTools, toolPolicy: profile.toolPolicy });
	await db.updateSettings({ askFirst: false });
	await start();
	await guide.getByText("Review setup", { exact: true }).click();
	await guide.getByText("write", { exact: true }).waitFor();
	assert.ok(await guide.evaluate((el) => el.scrollWidth <= el.clientWidth));
	await guide.getByText("Review setup", { exact: true }).click();
	await button("Insert example").click();
	assert.match(await input.inputValue(), /Markdown/);
	assert.equal((await server.runtime.listChannels()).length, 1);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "guide.md", content: "# My checklist\n" }, { id: "note" })]),
		fauxAssistantMessage("I wrote your checklist."),
	]);
	const started = page.waitForResponse("**/api/session-guide?*");
	await input.press("Enter");
	await page.getByText("I wrote your checklist.").waitFor();
	assert.equal((await started).status(), 200);
	const chat = page.url();
	const other = await page
		.context()
		.browser()
		.newPage({ viewport: { width: 390, height: 844 } });
	other.setDefaultTimeout(4500);
	try {
		await other.goto(`${server.url}/onboarding`);
		await other.getByRole("button", { name: "Resume guide", exact: true }).waitFor();
		assert.equal(await other.getByRole("button", { name: "Start guided session" }).count(), 0);
		await other.getByRole("button", { name: "Resume guide", exact: true }).click();
		await other.getByRole("button", { name: "Reopen chat", exact: true }).click();
		await other.getByRole("region", { name: "Guided session" }).getByText("Review the file").waitFor();
		assert.equal(other.url(), chat);
		assert.equal(await other.getByLabel("Message", { exact: true }).inputValue(), "");
		assert.ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await collectPage(other);
	} finally {
		await other.close();
	}
	await visitPage(page);
	await guide.getByText("Review the file").waitFor();
	await guide.getByRole("button", { name: "Files" }).click();
	await page
		.getByRole("button", { name: /^guide\.md/ })
		.first()
		.click();
	await guide.getByText("Try a small edit").first().waitFor();
	await button("Edit file").click();
	await page.getByLabel("File text").fill("My first edit");
	await page.route(
		"**/file?*",
		(route) =>
			route.request().method() === "PATCH"
				? route.fulfill({ status: 409, json: { error: "Practice retry" } })
				: route.continue(),
		{ times: 1 },
	);
	await button("Save file").click();
	await page.getByText("Practice retry").waitFor();
	assert.equal(await page.getByText("Find this chat again").count(), 0);
	await button("Save file").click();
	await guide.getByText("Find this chat again").first().waitFor();
	const agent = await db.getAgent("agent-tome");
	assert.equal(await readFile(join(agent.workspaceDir, "guide.md"), "utf8"), "My first edit");
	await guide.getByRole("button", { name: "Back to home" }).first().click();
	await page.setViewportSize({ width: 360, height: 750 });
	await guide.getByText("Reopen your conversation").waitFor();
	await visitPage(page);
	await button("Reopen chat").waitFor();
	assert.ok(
		await guide.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth),
	);
	await button("Reopen chat").click();
	await page.waitForURL(chat);
	await guide.getByText("You’re ready").waitFor();
	await guide.getByRole("button", { name: "Pair a phone" }).waitFor();
	await button("Finish guide").click();
	await visitPage(page);
	await page.getByText("I wrote your checklist.").waitFor();
	assert.equal(await guide.count(), 0);

	await start();
	await input.fill("How do I pack lightly?");
	faux.setResponses([fauxAssistantMessage("Pack just the essentials.")]);
	await input.press("Enter");
	await page.getByText("Pack just the essentials.", { exact: true }).waitFor();
	const skipped = new URL(page.url()).pathname.split("/").at(-1);
	await button("Skip file step").click();
	await button("Back to home").click();
	await button("Reopen chat").waitFor();
	await server.runtime.deleteChannel(skipped);
	await visitPage(page);
	await guide.getByText("Chat unavailable").waitFor();
	await button("Restart guide").click();
	await button("Insert example").waitFor();
	assert.equal(await readFile(join(agent.workspaceDir, "guide.md"), "utf8"), "My first edit");
}
