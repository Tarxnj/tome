import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { visitPage } from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";

export async function checkWorkspaceOptions(page, server) {
	const visit = async (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const click = (name) => button(name).click({ timeout: 5000 });
	const wait = (locator) => locator.waitFor({ timeout: 5000 });
	await page.setViewportSize({ width: 1190, height: 840 });
	await visit("/");
	assert.equal(await button("Agents").count(), 0);
	assert.equal(await button("Choose agent").count(), 0);
	await click("Collapse sidebar");
	await click("Show sidebar");
	await click("More");
	await click("Agent settings");
	await page.waitForURL("**/agent", { timeout: 5000 });
	const instructions = page.getByLabel("System instructions");
	await wait(instructions);
	const previous = await instructions.inputValue();
	await instructions.fill("Keep the summaries short.");
	await click("Save changes");
	await wait(button("Saved"));
	await visitPage(page);
	await wait(instructions);
	assert.equal(await instructions.inputValue(), "Keep the summaries short.");
	await instructions.fill(previous);
	await click("Save changes");
	await wait(button("Saved"));
	await click("New chat with tome");
	await page.waitForURL("**/channel/*");
	await wait(page.getByLabel("Message", { exact: true }));
	await visit("/");
	assert.equal(await button("Choose agent").count(), 0);
	await page.keyboard.press("Control+k");
	const search = page.getByLabel("Search commands, projects, pages, and conversations");
	await search.fill("Skills");
	await page.keyboard.press("Enter");
	await page.waitForURL("**/skills", { timeout: 5000 });
	await click("New skill");
	await page.getByPlaceholder("e.g. review-pr").fill("draft-check");
	await page.getByPlaceholder("Review pull request").fill("Check a draft");
	await page.getByPlaceholder(/Checks code quality/).fill("Check style");
	await page.getByPlaceholder(/Write the exact steps/).fill("Check punctuation, then suggest edits.");
	const discovery = page.getByRole("checkbox", { name: /Let the agent find/ });
	const sharing = page.getByRole("checkbox", { name: /Share with A2A/ });
	assert.equal(await discovery.isChecked(), false);
	assert.equal(await sharing.isChecked(), false);
	await discovery.check();
	await click("Save skill");
	await click("Edit Check a draft");
	assert.equal(await discovery.isChecked(), true);
	assert.equal(await sharing.isChecked(), false);
	await discovery.uncheck();
	await page.getByPlaceholder("Review pull request").fill("Review copy");
	await click("Save skill");
	await click("Delete Review copy");
	await button("Delete Review copy").waitFor({ state: "hidden", timeout: 5000 });
	const project = (await server.db.getAgent("agent-tome")).workspaceDir;
	const folder = join(project, ".agents", "skills", "team-check");
	await mkdir(folder, { recursive: true });
	const skill = "---\nname: team-check\ndescription: Prepare a team brief\n---\nList the upcoming decisions.";
	await writeFile(join(folder, "SKILL.md"), skill);
	await page.getByText("Project skills", { exact: true }).click();
	await page.getByLabel("Project for skills").selectOption("agent-tome");
	await page.getByText("Prepare a team brief", { exact: true }).click();
	await wait(page.getByText("List the upcoming decisions.", { exact: true }));
	await click("Enable this version");
	await wait(button("Disable"));
	await click("Disable");
	await wait(button("Enable this version"));
	await visit("/settings/providers");
	await page.getByText("OpenAI-compatible server", { exact: true }).click({ timeout: 5000 });
	await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Review server");
	await page.getByPlaceholder("http://127.0.0.1:11434/v1").fill(`${server.url}/v1`);
	await page.getByPlaceholder(/e.g. llama3.2/).fill("review");
	await click("Save endpoint");
	await click("Disconnect Review server");
	await button("Disconnect Review server").waitFor({ state: "hidden", timeout: 5000 });
}

export async function checkCommandPalette(page, server) {
	await visitPage(page, `${server.url}/`);
	await page.getByRole("button", { name: "Search", exact: true }).waitFor();
	const search = page.getByLabel("Search commands, projects, pages, and conversations");
	await page.keyboard.press("Control+k");
	await search.waitFor();
	const first = await search.getAttribute("aria-activedescendant");
	assert(first);
	await search.press("ArrowUp");
	assert.notEqual(await search.getAttribute("aria-activedescendant"), first);
	await search.press("ArrowDown");
	assert.equal(await search.getAttribute("aria-activedescendant"), first);
	await search.fill("Keyboard shortcuts");
	await search.press("Enter");
	await page.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
	await page.keyboard.press("Escape");
	for (const [title, path] of [
		["Data & Backup", "/settings/data"],
		["AI Providers", "/settings/providers"],
		["Appearance", "/settings/appearance"],
		["Layout", "/settings/layout"],
		["Plugins", "/settings/extensions"],
		["Home", "/"],
	]) {
		await page.keyboard.press("Control+k");
		await search.fill(title);
		await page
			.getByRole("option")
			.filter({ has: page.getByText(title, { exact: true }) })
			.first()
			.click();
		await page.waitForURL(server.url + path);
	}
}
