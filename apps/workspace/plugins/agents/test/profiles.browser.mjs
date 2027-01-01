import assert from "node:assert/strict";
import { fauxProvider, fauxAssistantMessage } from "@tome/ai";
import { createTestHost, collectPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkProfiles(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1360, height: 870 } });
	page.setDefaultTimeout(8000);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const item = (name) => page.getByRole("menuitem", { name, exact: true });
	const menu = button("tome menu");
	const sidebar = page.locator('[data-surface="sidebar"]');
	try {
		const model = fauxProvider({ provider: "picker", models: [{ id: "test", name: "Local model" }] });
		host.auth.models.setProvider(model.provider);
		model.setResponses([fauxAssistantMessage("Checked.")]);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "picker", defaultModel: "test" });
		const project = await host.db.createProject({ name: "Shared files", projectMachine: "" });
		await host.runtime.createChannel({ agentId: project.id, opening: "Original draft" });
		await fixture.open(page);
		await sidebar.getByText("Original draft").waitFor();
		assert.equal(await page.getByLabel(/Switch profile/).count(), 0);
		await menu.click();
		await item("New profile").click();
		await page.getByLabel("Profile name").fill("Unfinished");
		await page.keyboard.press("Escape");
		await page.getByLabel("Profile name").waitFor({ state: "hidden" });
		await menu.click();
		await item("New profile").click();
		await page.getByLabel("Profile name").fill("Researcher");
		await page.getByLabel("Instructions (optional)").fill("Keep a record of sources.");
		await button("Create profile").click();
		await button("New chat with Researcher").waitFor();
		const profile = (await host.db.listAgents()).find((a) => a.name === "Researcher");
		assert.equal(profile.kind, "profile");
		assert.match(profile.instructions, /Keep a record of sources/);
		await host.db.updateAgent(profile.id, { toolPolicy: "ask_always" });
		await collectPage(page);
		await fixture.open(page);
		const pill = button("Switch profile, current profile Researcher");
		await pill.waitFor();
		assert.equal(await sidebar.getByText("Original draft").count(), 0);
		await page.keyboard.press("Control+k");
		const search = page.getByLabel("Search commands, projects, pages, and conversations");
		const pendingSearch = page.waitForResponse((r) => r.url().includes("/api/search?"));
		await search.fill("Shared files");
		const response = await pendingSearch;
		assert.equal(new URL(response.url()).searchParams.get("profile"), profile.id);
		assert.deepEqual((await response.json()).messages, []);
		assert.equal(await page.getByRole("option").filter({ hasText: "Shared files" }).count(), 0);
		await search.press("Escape");
		await button("Choose project").click();
		await item("Shared files").click();
		const message = page.getByLabel("Message", { exact: true });
		await message.fill("/permissions");
		await message.press("Enter");
		const choice = page.getByRole("combobox", { name: "Chat approvals" });
		assert.equal(await choice.locator('option[value=""]').textContent(), "Ask each time (agent default)");
		await page.keyboard.press("Escape");
		await message.fill("Review the draft");
		await message.press("Enter");
		await page.waitForURL("**/channel/*");
		const chat = await host.db.getChannel(new URL(page.url()).pathname.split("/").at(-1));
		assert.equal(chat.profileId, profile.id);
		assert.equal(chat.projectId, project.id);
		await page.getByText("Checked.", { exact: true }).first().waitFor();
		await menu.click();
		await item("Agent settings").click();
		const name = page.getByLabel("Name", { exact: true });
		await name.fill("Reader");
		const scope = page.getByRole("combobox", { name: "Instruction files" });
		await scope.selectOption("root");
		const file = page.getByLabel("Add from file", { exact: true });
		const instructions = page.getByLabel("System instructions", { exact: true });
		await file.setInputFiles({ name: "bad.md", mimeType: "text/markdown", buffer: Buffer.from([0xff]) });
		await page.getByRole("alert").filter({ hasText: "UTF-8" }).waitFor();
		assert.equal(await instructions.inputValue(), profile.instructions);
		await file.setInputFiles({
			name: "rules.md",
			mimeType: "text/markdown",
			buffer: Buffer.from("Cite primary sources."),
		});
		await page.getByRole("alert").filter({ hasText: "UTF-8" }).waitFor({ state: "hidden" });
		const combined = `${profile.instructions}\n\nCite primary sources.`;
		assert.equal(await instructions.inputValue(), combined);
		assert.equal((await host.db.getAgent(profile.id)).instructions, profile.instructions);
		await page.route(
			`**/api/agents/${profile.id}`,
			(route) =>
				route.request().method() === "PATCH"
					? route.fulfill({ status: 503, json: { error: "Could not save this profile" } })
					: route.continue(),
			{ times: 1 },
		);
		await button("Save changes").click();
		await page.getByText("Could not save this profile").waitFor();
		assert.equal(await name.inputValue(), "Reader");
		assert.equal((await host.db.getAgent(profile.id)).name, "Researcher");
		await button("Save changes").click();
		await button("Saved").waitFor();
		assert.equal((await host.db.getAgent(profile.id)).name, "Reader");
		assert.equal((await host.db.getAgent(profile.id)).instructions, combined);
		assert.equal((await host.db.getAgent(profile.id)).instructionFiles, "root");
		await button("Back to home").click();
		await page.keyboard.press("Control+k");
		await search.fill("Checked");
		await page.getByRole("option").filter({ hasText: "Checked." }).first().click();
		await page.waitForURL(`**/channel/${chat.id}#entry-*`);
		await page.getByRole("region", { name: "Search match" }).getByText("Checked.", { exact: true }).waitFor();
		await menu.click();
		assert.equal(await item("Reader").getAttribute("aria-current"), "true");
		await item("tome").click();
		await sidebar.getByText("Original draft").waitFor();
		assert.equal(await sidebar.getByText("Review the draft").count(), 0);
		await page.setViewportSize({ width: 390, height: 844 });
		await button("Switch profile, current profile tome").click();
		assert.equal(await item("tome").getAttribute("aria-current"), "true");
		assert.notEqual(await item("Reader").getAttribute("aria-current"), "true");
		await item("Reader").click();
		await button("Switch profile, current profile Reader").waitFor();
		assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
		await collectPage(page);
		await host.db.updateAgent(profile.id, { paused: true });
		await fixture.open(page);
		await button("Manage agent").waitFor();
		await button("Choose project").click();
		await item("Shared files").click();
		assert.ok(await message.isDisabled(), "A project must not reactivate a paused profile");
		await button("Manage agent").click();
		await name.waitFor();
		assert.equal(await name.inputValue(), "Reader");
	} finally {
		await collectPage(page);
		await page.close();
		await fixture.dispose();
	}
}
