import assert from "node:assert/strict";
import { fauxProvider } from "@tome/ai";
import {
	createTestHost,
	collectPage,
	visitPage,
	webDistDir,
	selectPanel,
} from "../../../test/browser/browser-host.mjs";

export async function checkPanelMenu(page, press) {
	const tabs = page.locator(".workspace-tabs");
	const more = tabs.getByLabel("More panels");
	const menu = tabs.locator("details[open]");
	await press(more);
	await more.focus();
	const steps = menu.getByRole("button", { name: "Steps", exact: true });
	await steps.evaluate((row) => {
		row.addEventListener("pointerdown", () => document.activeElement?.blur(), { once: true });
	});
	await press(steps);
	await tabs.getByRole("button", { name: "Steps", pressed: true }).waitFor();
	await menu.waitFor({ state: "hidden" });
	await press(more);
	await menu.waitFor();
	await page.keyboard.press("Escape");
	await menu.waitFor({ state: "hidden" });
	assert.ok(await more.evaluate((el) => el === document.activeElement));
	await press(more);
	await menu.waitFor();
	await press(tabs.getByRole("button", { name: "Steps", pressed: true }));
	await menu.waitFor({ state: "hidden" });
}

export async function checkSettingsNavigation(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1400, height: 820 }, reducedMotion: "reduce" });
	page.setDefaultTimeout(6000);
	const button = (name, where = page) => where.getByRole("button", { name, exact: typeof name === "string" });
	const sections = page.getByRole("navigation", { name: "Settings sections" });
	const chatPanel = page.getByRole("region", { name: "Conversation settings" });
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	try {
		const model = fauxProvider({
			provider: "settings",
			models: [
				{ id: "first", name: "First", reasoning: true },
				{ id: "second", name: "Second", reasoning: true },
			],
		});
		host.auth.models.setProvider(model.provider);
		host.auth.models.setProvider(
			fauxProvider({
				provider: "writing",
				models: [{ id: "short", name: "Short replies", reasoning: false }],
			}).provider,
		);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "settings", defaultModel: "first" });
		const project = await host.db.createProject({ name: "Waterline", projectMachine: "" });
		const chat = await host.runtime.createChannel({ agentId: project.id, opening: "Review the draft" });
		const other = await host.runtime.createChannel({ agentId: project.id, opening: "Leave unchanged" });
		const initial = await host.db.getChannel(other.id);
		const path = `/channel/${chat.id}`;
		await fixture.open(page, path);
		const draft = page.getByLabel("Message", { exact: true });
		await draft.fill("Preserve this reply");
		await button("Share").click();
		const sharing = page.getByRole("dialog", { name: "Share this chat" });
		await sharing.waitFor();
		await page.keyboard.press("Escape");
		await sharing.waitFor({ state: "hidden" });
		await button("Computer").click();
		await checkPanelMenu(page, (item) => item.click());
		await selectPanel(page, "Files");
		const files = page.locator(".workspace-tabs").getByRole("button", { name: "Files", pressed: true, exact: true });
		await files.waitFor();
		await button("Settings").click();
		await sections.waitFor();
		assert.equal(await page.getByRole("button", { name: "New chat", exact: true }).isVisible(), false);
		const find = page.getByRole("searchbox", { name: "Find a setting" });
		assert.ok(await find.evaluate((el) => el === document.activeElement), "Start in settings search");
		await find.fill("pair");
		await button("Devices", sections).waitFor();
		assert.equal(await button(/^Projects\b/, sections).count(), 0);
		await find.dispatchEvent("keydown", { key: "Escape", isComposing: true });
		await find.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
		assert.equal(await find.inputValue(), "pair");
		await find.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
		assert.equal(await find.inputValue(), "pair");
		await find.press("Enter");
		await page.getByRole("heading", { name: "Devices", exact: true }).waitFor();
		assert.equal(await find.inputValue(), "");
		await find.fill("waterline");
		await button(/^Waterline\b/, sections).waitFor();
		assert.equal(await button(/^Projects\b/, sections).count(), 0);
		await button("Clear search").click();
		assert.equal(await find.inputValue(), "");
		assert.ok(await find.evaluate((el) => el === document.activeElement));
		await find.fill("run commands");
		await button(/^Coding tools\b/, sections).waitFor();
		await find.press("Enter");
		const match = page.getByRole("dialog", { name: "Coding tools" });
		await match.getByRole("switch", { name: "Run commands" }).waitFor();
		await button("Cancel", match).click();
		await find.fill("zzz");
		await sections.getByText("No matching settings").waitFor();
		await find.press("Escape");
		await button(/^Projects\b/, sections).click();
		await button(/^Waterline\b/, sections).waitFor();
		await button(/^Agent tools\b/, sections).click();
		await button(/^Coding tools\b/, sections).click();
		const tools = page.getByRole("dialog", { name: "Coding tools" });
		await tools.getByRole("switch", { name: "Read files" }).waitFor();
		assert.equal(await tools.getByText(/^Web access/).count(), 0);
		await button("Cancel", tools).click();
		await button(/^All tools\b/, sections).click();
		const allTools = page.getByRole("dialog", { name: "Tool access" });
		await allTools.getByText(/^Web access/).waitFor();
		await button("Cancel", allTools).click();
		for (const label of ["Apps", "Skills"]) {
			await button(new RegExp(`^${label}`), sections).click();
			await page.waitForURL(`**/settings/${label.toLowerCase()}`);
		}
		await button("Workspace defaults", sections).click();
		const details = page.getByRole("region", { name: "Settings details" });
		const picker = page.getByRole("dialog", { name: "Choose model" });
		async function selectModel(current, name) {
			await button(`Choose model, currently ${current}`, details).click();
			await button(new RegExp(`^${name}`), picker).click();
			await button(`Choose model, currently ${name}`, details).waitFor();
		}
		const search = picker.getByLabel("Search models");
		await button("Choose model, currently First", details).click();
		await search.fill("second");
		await search.press("Escape");
		await picker.waitFor({ state: "hidden" });
		await button("Choose model, currently First", details).click();
		assert.equal(await search.inputValue(), "");
		await search.press("ArrowDown");
		assert.ok(
			await button(/^First/, picker).evaluate((el) => el === document.activeElement),
			"Focus the first model",
		);
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await button("Choose model, currently Second", details).waitFor();
		assert.equal((await host.db.getSettings()).defaultModel, "second");
		await selectModel("Second", "First");
		await button("Choose model, currently First", details).click();
		await search.fill("nothing available");
		await search.press("Enter");
		await picker.getByText(/No models match/).waitFor();
		await search.fill("s");
		await search.press("Enter");
		assert.ok(await button(/^First/, picker).evaluate((el) => el === document.activeElement));
		await page.keyboard.press("ArrowUp");
		assert.ok(await search.evaluate((el) => el === document.activeElement));
		await search.press("ArrowUp");
		assert.ok(await button(/^Short replies/, picker).evaluate((el) => el === document.activeElement));
		assert.match(await button(/^Short replies/, picker).innerText(), /writing/i);
		await page.keyboard.press("ArrowDown");
		assert.ok(await search.evaluate((el) => el === document.activeElement));
		await search.fill("short replies");
		await button(/^Short replies/, picker).waitFor();
		await search.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
		assert.ok(await search.evaluate((el) => el === document.activeElement));
		assert.equal((await host.db.getSettings()).defaultProvider, "settings");
		await search.press("Enter");
		await button("Choose model, currently Short replies", details).waitFor();
		assert.equal((await host.db.getSettings()).defaultProvider, "writing");
		await button("Choose model, currently Short replies", details).click();
		await search.fill("first");
		await search.press("Enter");
		await button("Choose model, currently First", details).waitFor();
		await button("Choose model, currently First", details).click();
		await button("Manage providers", picker).click();
		await page.waitForURL("**/settings/providers");
		const provider = page.getByRole("searchbox", { name: "Find a provider" });
		await provider.fill("local model");
		await page.getByRole("button", { name: /^Ollama/ }).waitFor();
		await provider.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
		assert.ok(await provider.evaluate((el) => el === document.activeElement));
		await provider.press("Escape");
		assert.equal(await provider.inputValue(), "");
		assert.ok(await provider.evaluate((el) => el === document.activeElement));
		assert.equal(new URL(page.url()).pathname, "/settings/providers");
		await button("Workspace defaults", sections).click();
		const directory = details.getByLabel("Default workspace directory");
		const current = await directory.inputValue();
		const next = `${current}-test`;
		await directory.fill(next);
		await button("Save changes", details).click();
		await button("Saved", details).waitFor();
		assert.equal((await host.db.getAgent("agent-tome")).workspaceDir, next);
		assert.equal(await button(/^Agent tools\b/, sections).getAttribute("aria-expanded"), "true");
		const remembered = await sections.evaluate((el) => {
			el.parentElement.scrollTop = 135;
			return el.parentElement.scrollTop;
		});
		const visibleSearch = await find.boundingBox();
		assert.ok(visibleSearch && visibleSearch.y >= 0, "Keep the search control visible when scrolling");
		await page.setViewportSize({ width: 375, height: 760 });
		await sections.waitFor({ state: "hidden" });
		const location = page.url();
		await button("Open navigation").press("Enter");
		const drawer = page.getByRole("complementary", { name: "Threads" });
		await drawer.getByLabel("Filter by project").selectOption(project.id);
		await button("Clear project filter for Waterline", drawer).press("Enter");
		await page.keyboard.press("Escape");
		await drawer.waitFor({ state: "hidden" });
		assert.equal(page.url(), location, "Escape dismisses the drawer without navigating the settings page behind it.");
		await button("Back to settings").click();
		await button(/^Waterline\b/, sections).waitFor();
		assert.equal(await button(/^Agent tools\b/, sections).getAttribute("aria-expanded"), "true");
		assert.ok(remembered > 0 && (await sections.evaluate((el) => el.parentElement.scrollTop)) > 0);
		await page.setViewportSize({ width: 1400, height: 820 });
		await button("Preferences", sections).click();
		await page.getByRole("textbox", { name: "Your name", exact: true }).waitFor();
		await button("Keyboard shortcuts", sections).click();
		await page.getByRole("heading", { name: "Keyboard shortcuts" }).waitFor();
		await page.setViewportSize({ width: 320, height: 530 });
		await button("Done").press("Tab");
		assert.ok(
			await details.evaluate(
				(element) => document.activeElement === element && getComputedStyle(element).outlineStyle !== "none",
			),
		);
		await page.keyboard.press("PageDown");
		await page.waitForFunction(() => document.querySelector(".settings-detail")?.scrollTop > 0);
		await page.setViewportSize({ width: 1400, height: 820 });
		await button("Close settings").waitFor();
		await page.keyboard.press("Escape");
		await page.waitForURL(host.url + path);
		await files.waitFor();
		assert.equal(await draft.inputValue(), "Preserve this reply");

		await button("Actions for Review the draft").click();
		await page.getByRole("menuitem", { name: "Chat settings" }).click();
		await page.waitForURL(`${host.url + path}/settings`);
		await chatPanel.waitFor();
		assert.equal(await chatPanel.getByText("Data & Backup").count(), 0);
		await button("Choose model, currently First", chatPanel).click();
		await page
			.getByRole("dialog", { name: "Choose model" })
			.getByRole("button", { name: /^Second/ })
			.click();
		await button("Choose model, currently Second", chatPanel).waitFor();
		assert.equal((await host.db.getChannel(chat.id)).modelId, "second");
		await button("Use default model", chatPanel).click();
		await button("Choose model, currently First", chatPanel).waitFor();
		await chatPanel.getByText("From workspace defaults").waitFor();
		assert.equal((await host.db.getChannel(chat.id)).modelId, null);
		assert.equal((await host.db.getChannel(other.id)).modelId, initial.modelId);
		const policy = chatPanel.getByRole("combobox", { name: "Chat approvals" });
		await policy.selectOption("ask_always");
		await page.waitForFunction(
			() => document.querySelector('section[aria-label="Conversation settings"] select')?.value === "ask_always",
		);
		assert.equal((await host.db.getChannel(chat.id)).approvalMode, "ask_always");
		await page.goBack();
		await files.waitFor();
		await page.keyboard.press("Control+k");
		const palette = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
		await palette.fill("Open settings");
		await palette.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
		assert.ok(await palette.isVisible(), "Let the input method finish before opening settings.");
		await page.keyboard.press("Enter");
		await chatPanel.waitFor();
		await page.setViewportSize({ width: 320, height: 790 });
		await button("Close chat settings panel").waitFor();
		const tabs = page.locator(".workspace-tabs");
		await button("Preview", tabs).waitFor({ state: "hidden" });
		assert.equal(await tabs.locator("button[aria-pressed]:visible").count(), 1);
		const more = tabs.getByLabel("More panels");
		await more.press("Enter");
		await button("Preview", tabs).waitFor();
		await more.press("Enter");
		await button("Preview", tabs).waitFor({ state: "hidden" });
		assert.equal(await policy.inputValue(), "ask_always");
		await policy.selectOption("");
		await page.waitForFunction(
			() => document.querySelector('section[aria-label="Conversation settings"] select')?.value === "",
		);
		assert.equal((await host.db.getChannel(chat.id)).approvalMode, null);
		assert.equal((await host.db.getChannel(other.id)).approvalMode, initial.approvalMode);
		await button("Close chat settings panel").click();
		await page.waitForURL(host.url + path);
		assert.equal(await draft.inputValue(), "Preserve this reply");
		await button("Conversation details").click();
		await button("Chat settings", page.getByRole("dialog")).click();
		await chatPanel.waitFor();
		await visitPage(page);
		await chatPanel.waitFor();
		await button("Choose model, currently First", chatPanel).click();
		await button("Manage providers", picker).click();
		await page.waitForURL("**/settings/providers");
		await button("Open navigation").click();
		await button("Settings").click();
		await chatPanel.waitFor();
		await page.setViewportSize({ width: 1400, height: 820 });
		await button("Project settings", chatPanel).click();
		await page.getByLabel("Project instructions", { exact: true }).waitFor();
		assert.equal(new URL(page.url()).pathname, `/agent/${project.id}`);
		await button("Settings").click();
		await find.fill("Waterline");
		await find.press("Enter");
		await page.getByLabel("Project instructions", { exact: true }).waitFor();
		await button("Settings for Waterline").click();
		await page.getByLabel("Project instructions", { exact: true }).waitFor();
		await button("Settings").click();
		async function openAgentSettings() {
			await button(/^Agent settings\b/, sections).press("Enter");
			const back = button("Back to home");
			await back.waitFor();
			const region = page.getByRole("region", { name: "tome", exact: true });
			assert.ok(await region.isVisible(), "Agent settings should announce the agent name");
			assert.ok(await region.evaluate((element) => element === document.activeElement));
			await page.keyboard.press("Tab");
			assert.ok(await back.evaluate((element) => element === document.activeElement));
		}
		await openAgentSettings();
		const personal = page.getByLabel("Workspace directory", { exact: true });
		await personal.fill(`${next}-personal`);
		await button("Save changes").click();
		await button("Saved").waitFor();
		await button("Settings").click();
		await button("Change it in Agent settings").click();
		await button("Use default folder").click();
		assert.equal(await personal.inputValue(), next);
		await button("Save changes").click();
		await button("Saved").waitFor();
		assert.equal((await host.db.getAgent("agent-tome")).workspaceDir, next);
		await page.setViewportSize({ width: 390, height: 844 });
		await visitPage(page, `${host.url}/settings`);
		await openAgentSettings();
		await visitPage(page, `${host.url}/settings/devices`);
		await page.getByRole("heading", { name: "Devices", exact: true }).waitFor();
		assert.ok(
			await details.evaluate((element) => element !== document.activeElement),
			"Direct links leave focus at the start of the page",
		);
		await button("Done").press("Tab");
		assert.ok(
			await details.evaluate(
				(element) => element === document.activeElement && getComputedStyle(element).outlineStyle !== "none",
			),
		);
		assert.deepEqual(errors, []);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
