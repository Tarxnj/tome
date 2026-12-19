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
		await page.getByLabel("Profile name").fill("Researcher");
		await button("Create profile").click();
		await button("New chat with Researcher").waitFor();
		const profile = (await host.db.listAgents()).find((a) => a.name === "Researcher");
		assert.equal(profile.kind, "profile");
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
		await button("Back to home").click();
		await page.keyboard.press("Control+k");
		await search.fill("Checked");
		await page.getByRole("option").filter({ hasText: "Checked." }).first().click();
		await page.waitForURL(`**/channel/${chat.id}`);
		await menu.click();
		await item("tome").click();
		await sidebar.getByText("Original draft").waitFor();
		assert.equal(await sidebar.getByText("Review the draft").count(), 0);
		await page.setViewportSize({ width: 390, height: 844 });
		await button("Switch profile, current profile tome").click();
		await item("Reader").click();
		await button("Switch profile, current profile Reader").waitFor();
		assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
	} finally {
		await collectPage(page);
		await page.close();
		await fixture.dispose();
	}
}
