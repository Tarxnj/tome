import { blockStorageListing, rejectNextWrite } from "../../extension-manager/test/device-files.browser.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage } from "@tome/ai";
import { clickToReload, collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkLayoutPresets({ page, server }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", opening: "Review the plan" });
	const button = (name) => page.getByRole("button", { name, exact: true });
	await visitPage(page, `${server.url}/settings/layout`);
	await button("Pin Projects").click();
	await button("Move Projects up").click();
	const other = await page.context().newPage();
	try {
		await visitPage(other, `${server.url}/settings/layout`);
		const left = other.getByRole("button", { name: "Panel on left" });
		await left.waitFor();
		await page.getByLabel("Layout name").fill("Review");
		await button("Save layout").click();
		await button("Apply Review").waitFor();
		await left.click();
		await page.getByRole("button", { name: "Panel on left", pressed: true }).waitFor();
		await visitPage(page);
		await button("Panel on left").waitFor();
		assert.equal(await button("Apply Review").count(), 1, "Moving a panel in another tab must keep saved layouts");
		await button("Apply Review").click();
		await collectPage(other);
	} finally {
		await other.close();
	}
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await button("Computer").click();
	await button("Split workspace").click();
	const split = page.getByRole("separator", { name: "Resize split", exact: true });
	for (const action of ["Reset layout", "Apply Review"]) {
		await split.press("End");
		assert.equal(await split.getAttribute("aria-valuenow"), "75");
		await button("Settings").click();
		await button("Layout").click();
		await button(action).click();
		await button("Close settings").click();
		assert.equal(await split.getAttribute("aria-valuenow"), "50", action);
	}
	const shortcut = { name: "Projects", exact: true };
	await page.locator("footer").getByRole("button", shortcut).click();
	await page.waitForURL(`${server.url}/projects`);
	await page.setViewportSize({ width: 390, height: 844 });
	await visitPage(page, `${server.url}/`);
	await button("Open navigation").click();
	const nav = page.getByRole("navigation", { name: "Mobile navigation" });
	await nav.getByRole("button", shortcut).click();
	await page.waitForURL(`${server.url}/projects`);
}

export async function checkProjectWorkspaces({ page, server, browser, faux }) {
	const site = await server.db.createProject({ name: "Field guide", projectMachine: "" });
	const play = await server.db.createProject({ name: "Stage notes", projectMachine: "" });
	const first = await server.runtime.createChannel({ agentId: site.id, opening: "Build a guide" });
	const second = await server.runtime.createChannel({ agentId: play.id, opening: "Review the play" });
	const personal = await server.runtime.createChannel({ agentId: "agent-tome", opening: "Dinner ideas" });
	const visit = (path) => visitPage(page, server.url + path);
	const open = (chat) => visit(`/channel/${chat.id}`);
	const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
	const moduleFile = page.getByLabel("Workspace module file");
	const device = page.getByRole("combobox", { name: "Chat workspace", exact: true });
	const project = page.getByRole("group", { name: "Project workspace" });
	const field = (name) => project.getByRole("combobox", { name, exact: true });
	const pane = page.locator("[data-workspace-pane]");
	const input = page.getByLabel("Message", { exact: true });
	const custom = page.getByPlaceholder("Write a draft…");
	const nav = page.getByRole("complementary", { name: "Threads" });
	const studio = fileURLToPath(new URL("../../../examples/studio.mjs", import.meta.url));
	const install = async (file) => {
		await moduleFile.setInputFiles(file);
		await button("Trust and install").click();
		await device.waitFor();
	};
	await visit("/settings/extensions");
	await install(studio);
	await device.selectOption("");
	await visit("/settings/layout");
	await button("Panel on left").click();
	await page.getByLabel("Layout name").fill("Beside my work");
	await button("Save layout").click();
	await button("Panel on right").click();
	await field("Project").selectOption(site.id);
	await field("Workspace").selectOption("local:studio");
	await field("Saved layout").selectOption("Beside my work");
	const viewKey = `tome.project.view.${site.id}`;
	// Another tab has changed the workspace, but this tab has yet to receive the storage event.
	await page.evaluate((key) => {
		const latest = JSON.parse(localStorage.getItem(key));
		localStorage.setItem(key, JSON.stringify({ ...latest, workspace: "" }));
	}, viewKey);
	await field("Open beside chat").selectOption("preview");
	assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), viewKey), {
		layout: "Beside my work",
		panel: "preview",
		workspace: "",
	});
	await field("Workspace").selectOption("local:studio");
	await field("Project").selectOption(play.id);
	assert.equal(await field("Saved layout").inputValue(), "");
	await field("Workspace").selectOption({ label: "Standard" });
	await field("Saved layout").selectOption("Beside my work");
	await field("Saved layout").selectOption("");
	await field("Open beside chat").selectOption("activity");
	await field("Open beside chat").selectOption("");
	assert.deepEqual(await page.evaluate((id) => JSON.parse(localStorage.getItem(`tome.project.view.${id}`)), play.id), {
		workspace: "",
	});
	await field("Open beside chat").selectOption("notes");
	await open(first);
	await custom.waitFor();
	await page.getByRole("complementary", { name: "Document preview" }).waitFor();
	const side = () => pane.evaluate((el) => getComputedStyle(el).order);
	assert.equal(await side(), "-2");
	const divider = page.getByRole("separator", { name: /^Resize .* panel$/i });
	const width = () => divider.getAttribute("aria-valuenow");
	const initialWidth = await width();
	await rejectNextWrite(page, viewKey);
	await divider.press("ArrowRight");
	assert.equal(await width(), initialWidth);
	await divider.press("ArrowRight");
	const adjustedWidth = await width();
	assert.notEqual(adjustedWidth, initialWidth);
	await custom.fill("Keep this while switching");
	await pane.getByLabel("More panels").click();
	await button("Panel below chat").click();
	await divider.and(page.locator('[aria-orientation="horizontal"]')).waitFor();
	await divider.press("ArrowUp");
	const adjustedHeight = await width();
	await page.setViewportSize({ width: 390, height: 844 });
	await pane.waitFor({ state: "detached" });
	assert.equal(await custom.inputValue(), "Keep this while switching");
	await page.setViewportSize({ width: 1360, height: 870 });
	await pane.waitFor();
	assert.equal(await width(), adjustedHeight);
	await nav.getByRole("button", { name: /^Review the play/ }).click();
	await page.getByRole("button", { name: "Close notes panel", exact: true }).waitFor();
	assert.equal(await side(), "0");
	assert.equal(await width(), initialWidth);
	assert.equal(await custom.count(), 0);
	await nav.getByRole("button", { name: /^Build a guide/ }).click();
	await custom.waitFor();
	assert.equal(await custom.inputValue(), "Keep this while switching");
	assert.equal(await width(), adjustedHeight);
	await pane.getByLabel("More panels").click();
	await button("Panel on left").click();
	await divider.and(page.locator('[aria-orientation="vertical"]')).waitFor();
	assert.equal(await width(), adjustedWidth);
	await button("Close preview").click();
	await input.fill("Leave the panel closed");
	await button("Settings").click();
	await button("Close settings").click();
	await input.waitFor();
	assert.equal(await pane.count(), 0);
	assert.equal(await input.inputValue(), "Leave the panel closed");
	await open(personal);
	await input.waitFor();
	assert.equal(await custom.count(), 0);
	assert.equal(await pane.count(), 0);
	await visit("/");
	await input.fill("Inspect the plan");
	await button("Choose project").click();
	await page.getByRole("menuitem", { name: "Field guide" }).click();
	await custom.waitFor();
	assert.equal(await custom.inputValue(), "Inspect the plan");
	await button("Field guide").first().click();
	await page.getByRole("menuitem", { name: "No project" }).click();
	await custom.waitFor({ state: "detached" });
	assert.equal(await input.inputValue(), "Inspect the plan");
	await button("Choose project").click();
	await page.getByRole("menuitem", { name: "Field guide" }).click();
	faux.setResponses([fauxAssistantMessage("All set.")]);
	await custom.press("Enter");
	await page.getByText("All set.", { exact: true }).first().waitFor();
	assert.equal((await server.db.getChannel(page.url().split("/").at(-1))).projectId, site.id);
	await pane.waitFor();
	await nav.getByRole("button", { name: "New chat", exact: true }).click();
	await input.waitFor();
	assert.equal(await input.inputValue(), "");
	assert.equal(await custom.count(), 0);

	const other = await browser.newPage();
	try {
		const transcript = "**/assets/chat-transcript-*.js";
		await other.route(transcript, (route) => route.abort());
		await other.goto(`${server.url}/channel/${first.id}`);
		const reload = other.getByRole("button", { name: "Reload tome", exact: true });
		await reload.waitFor();
		assert.equal(await other.getByRole("button", { name: "Use standard workspace" }).count(), 0);
		await other.unroute(transcript);
		await clickToReload(other, reload);
		await other.getByLabel("Message", { exact: true }).waitFor();
		assert.equal(await other.getByPlaceholder("Write a draft…").count(), 0);
		await other.getByRole("button", { name: "Close preview", exact: true }).waitFor();
		assert.equal(
			await other.locator("[data-workspace-pane]").count(),
			1,
			"The opening panel syncs without the installed workspace",
		);
		assert.equal(await other.getByLabel("Message", { exact: true }).inputValue(), "");
		await collectPage(other);
	} finally {
		await other.close();
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await open(first);
	await custom.waitFor();
	assert.equal(await pane.count(), 0);
	await visit("/settings/layout");
	await field("Project").selectOption(site.id);
	assert.equal(await field("Workspace").inputValue(), "local:studio");
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	await rejectNextWrite(page, viewKey);
	await button("Delete Beside my work").click();
	await page.getByText("This browser could not save the layout.").waitFor();
	assert.equal(await field("Saved layout").inputValue(), "Beside my work");
	await button("Delete Beside my work").click();
	assert.equal(await field("Saved layout").count(), 0);
	await page.getByLabel("Layout name").fill("Beside my work");
	await button("Save layout").click();
	assert.equal(await field("Saved layout").inputValue(), "");
	await page.setViewportSize({ width: 1360, height: 870 });
	await open(first);
	await pane.waitFor();
	assert.equal(await side(), "0");
	await visit("/settings/extensions");
	await device.selectOption("local:studio");
	await open(second);
	await input.waitFor();
	assert.equal(await custom.count(), 0, "Explicit Standard wins over any device module");
	await visit("/settings/extensions");
	await button("Remove workspace").click();
	await install(studio);
	await device.selectOption("");
	await open(first);
	await input.waitFor();
	assert.equal(await custom.count(), 0, "Reinstalling a name cannot restore its removed assignment");
	await visit("/settings/layout");
	await field("Project").selectOption(site.id);
	await button("Use device defaults").click();
	await open(first);
	await input.waitFor();
	assert.equal(await pane.count(), 0);

	await visit("/settings/extensions");
	await install({
		name: "broken.mjs",
		mimeType: "text/javascript",
		buffer: Buffer.from("export default () => ({ ModelPicker: true })"),
	});
	await device.selectOption("local:studio");
	await visit("/settings/layout");
	await field("Project").selectOption(site.id);
	await field("Workspace").selectOption("local:broken");
	await open(first);
	const recover = button("Use standard workspace");
	await recover.waitFor();
	await rejectNextWrite(page, viewKey);
	await clickToReload(page, recover);
	await device.waitFor();
	assert.equal(new URL(page.url()).pathname, "/settings/extensions");
	await open(first);
	await clickToReload(page, recover);
	await input.waitFor();
	assert.equal(await custom.count(), 0);
	await open(personal);
	await custom.waitFor();
	await visit("/settings/extensions");
	assert.equal(await device.inputValue(), "local:studio", "Project recovery leaves the device default intact");
}

export async function checkProjectSetup({ page, server }) {
	const project = await server.db.createProject({ name: "Winter release", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, opening: "Release notes" });
	const visit = (path) => visitPage(page, server.url + path);
	const open = () => visit(`/channel/${chat.id}`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const field = (name) => page.getByRole("combobox", { name, exact: true });
	const input = page.getByLabel("Message", { exact: true });
	const install = button("Trust and install");
	const store = `tome.project.view.${project.id}`;
	const warning = page.getByText(/Could not save the workspace/);
	const transient = await server.db.createProject({ name: "Unfinished", projectMachine: "" });
	await visit("/settings/layout");
	await field("Project").selectOption(project.id);
	await rejectNextWrite(page, store);
	await field("Open beside chat").selectOption("files");
	await warning.waitFor();
	assert.equal(await field("Open beside chat").inputValue(), "");
	const saved = await page.request.get(`${server.url}/api/preferences`, { headers: { "x-tome-token": server.token } });
	assert.ok(saved.ok());
	assert.equal((await saved.json()).preferences.projects?.[project.id], undefined);
	await field("Open beside chat").selectOption("files");
	await warning.waitFor({ state: "hidden" });
	await visit("/settings/extensions");
	const file = fileURLToPath(new URL("../../../examples/review.mjs", import.meta.url));
	await page.getByLabel("Workspace module file").setInputFiles(file);
	const target = field("Apply workspace to");
	await target.selectOption(transient.id);
	const result = await fetch(`${server.url}/api/agents/${transient.id}`, {
		method: "DELETE",
		headers: { "x-tome-token": server.token, "content-type": "application/json" },
	});
	assert.equal(result.status, 200);
	await target.locator("option:checked:disabled").waitFor({ state: "attached" });
	assert.ok(await install.isDisabled(), "A missing install target must not apply the module to the whole device");
	await target.selectOption(project.id);
	await rejectNextWrite(page, store);
	await install.click();
	await warning.waitFor();
	assert.equal(await page.evaluate(() => localStorage.getItem("tome.workspace.module.review")), null);
	await install.click();
	await install.waitFor({ state: "hidden" });
	assert.equal(await field("Chat workspace").inputValue(), "");
	await page.getByLabel("Workspace module file").setInputFiles(file);
	await field("Apply workspace to").waitFor();
	assert.equal(await field("Apply workspace to").inputValue(), "$keep");
	await install.click();
	await install.waitFor({ state: "hidden" });
	assert.equal(await field("Chat workspace").inputValue(), "");
	await visit("/");
	await input.waitFor();
	assert.equal(await button("Add checklist").count(), 0);
	await open();
	await page.locator(".workspace-tabs").getByRole("button", { name: "Files", pressed: true, exact: true }).waitFor();
	await input.fill("Check the entry point.");
	await button("Add checklist").click();
	assert.match(await input.inputValue(), /^Check the entry point\.\n\nReview the changes/);
	assert.ok(await button("Checklist added").isDisabled());
	assert.equal(await page.locator("[data-message]").count(), 0);
	await button("Settings").click();
	await page.getByRole("button", { name: /^Layout/ }).click();
	await field("Project").waitFor();
	assert.equal(await field("Project").inputValue(), project.id);
	await field("Workspace").selectOption({ label: "Device default" });
	await blockStorageListing(page);
	await field("Workspace").waitFor({ state: "hidden" });
	assert.equal(await field("Open beside chat").inputValue(), "files");
	await button("Close settings").click();
	await input.waitFor();
	assert.equal(await button("Add checklist").count(), 0);
	assert.match(await input.inputValue(), /Check the entry point/);
	await visit("/settings/extensions");
	await button("Remove Review (installed)").click();
	assert.equal(await field("Chat workspace").count(), 0);
	// A connected host restores the last committed panel. Without sync, corrupt settings fall back to a closed pane.
	await page.evaluate((key) => localStorage.setItem(key, "{malformed"), store);
	await open();
	await page.locator(".workspace-tabs").getByRole("button", { name: "Files", pressed: true, exact: true }).waitFor();
	await visit("/settings/appearance");
	const sync = (checked) => page.getByRole("switch", { name: "Sync across my devices", checked });
	await sync(true).click();
	await sync(false).waitFor();
	await page.evaluate((key) => localStorage.setItem(key, "{malformed"), store);
	await open();
	await input.waitFor();
	assert.equal(await page.locator("[data-workspace-pane]").count(), 0);
	await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ panel: "terminal" })), store);
	await open();
	await input.waitFor();
	assert.equal(await page.locator("[data-workspace-pane]").count(), 0);
}
