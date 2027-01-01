import { checkQueuedAttachments } from "../../plugins/chat/test/queued-attachments.browser.mjs";
import { checkStreamingEndpoint } from "../../plugins/providers/test/streaming-endpoint.browser.mjs";
import { checkMessageQueue } from "../../plugins/chat/test/message-queue.browser.mjs";
import { checkReplyStream } from "../../plugins/chat/test/reply-stream.browser.mjs";
import { checkStepHistory } from "../../plugins/chat/test/steps.browser.mjs";
import { checkTurnActivity } from "../../plugins/chat/test/turn-activity.browser.mjs";
import { checkAutomations } from "../../plugins/inbox/test/automations.browser.mjs";
import { checkWrittenFile } from "../../plugins/tools/test/open-written-file.browser.mjs";
import { checkPreviewAccess } from "../../plugins/tools/test/tool-access.browser.mjs";
import { checkRemoteFiles } from "../../plugins/execution/test/remote-files.browser.mjs";
import { checkSharedArchive } from "../../plugins/workspace/test/archive.browser.mjs";
import { checkResponsiveNavigation } from "../../plugins/workspace/test/responsive-navigation.browser.mjs";
import { checkInteractiveAnswer } from "../../plugins/chat/test/interactive-answer.browser.mjs";
import { checkModelTools } from "../../plugins/providers/test/model-tools.browser.mjs";
import { checkProfiles } from "../../plugins/agents/test/profiles.browser.mjs";
import { checkHomeDrafts } from "../../plugins/home/test/drafts.browser.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { fauxProvider, fauxAssistantMessage } from "@tome/ai";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import {
	createTestHost,
	collectPage,
	expectActionFailure,
	visitPage,
	webDistDir,
	chromiumOptions,
} from "./browser-host.mjs";
import { checkBrowserRetry } from "../../plugins/computer/test/computer.browser.mjs";
import { checkLivePreview } from "../../plugins/preview/test/live-preview.browser.mjs";
import { checkLongSidebar } from "../../plugins/workspace/test/palette.browser.mjs";
import { checkLongConversation, checkMissingFormatter } from "../../plugins/chat/test/long-conversation.browser.mjs";
import { checkRepository } from "../../plugins/git/test/repository.browser.mjs";
import { checkHostControls } from "../../plugins/installation/test/background.browser.mjs";

const assets = join(webDistDir, "assets");
const files = readdirSync(assets).filter((name) => /\.(js|css|json)$/.test(name));
assert.ok(files.some((name) => name.endsWith(".json")));
for (const name of files) {
	const file = join(assets, name);
	const body = readFileSync(file);
	if (body.length < 1536) continue;
	assert.deepEqual(brotliDecompressSync(readFileSync(`${file}.br`)), body, name);
	assert.deepEqual(gunzipSync(readFileSync(`${file}.gz`)), body, name);
}

export const projectChecks = [
	checkStartPage,
	checkResponsiveNavigation,
	checkSharedArchive,
	checkRemoteFiles,
	checkInteractiveAnswer,
	checkModelTools,
	checkReplyStream,
	checkMessageQueue,
	checkStreamingEndpoint,
	checkQueuedAttachments,
	checkWorkspaceScope,
	checkProfiles,
	checkHomeDrafts,
	checkMemoryReconnect,
	checkConversationErrors,
	checkAppService,
	checkHostControls,
	checkPreviewAccess,
	checkBrowserRetry,
	checkRepository,
	checkLongSidebar,
	checkLongConversation,
	checkMissingFormatter,
	checkWrittenFile,
	checkTurnActivity,
	checkStepHistory,
	checkAutomations,
	checkLivePreview,
];

export async function checkProjects(checks) {
	const browser = await chromium.launch(chromiumOptions);
	try {
		for (const check of checks) await check(browser);
	} finally {
		await browser.close();
	}
}

if (import.meta.main) await checkProjects(projectChecks);

async function checkStartPage(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage();
	page.setDefaultTimeout(5000);
	try {
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		const remote = await fixture.host.db.createProject({ name: "QA", projectMachine: "studio" });
		await fixture.open(page, "/");
		const button = (name) => page.getByRole("button", { name, exact: true });
		await button("Choose project").waitFor();
		assert.equal(await page.getByRole("group", { name: "Suggested prompts" }).count(), 0);
		const permissions = page.getByRole("button", { name: /^Chat approvals,/ });
		await permissions.press("Enter");
		const policy = page.getByRole("combobox", { name: "Chat approvals" });
		await policy.selectOption("ask_always");
		await button("Chat approvals, Ask each time").click();
		await policy.selectOption("");
		await button("Chat approvals, Default permissions").waitFor();
		const size = page.viewportSize();
		await page.setViewportSize({ width: 320, height: 690 });
		await page.evaluate(() => document.fonts.ready);
		for (const name of ["Choose project", "Work location, This computer"]) {
			assert.ok(
				await button(name)
					.locator("span")
					.first()
					.evaluate((label) => label.scrollWidth <= label.clientWidth),
				name,
			);
		}
		await page.setViewportSize(size);
		assert.equal(await button("Change wallpaper").count(), 0);
		assert.equal(await page.getByRole("navigation", { name: "Workspace shortcuts" }).count(), 0);
		await button("Choose project").click();
		await page.getByRole("menuitem", { name: /QA/ }).click();
		await button("Work location, SSH · studio").click();
		const location = page.getByRole("dialog", { name: "Work location" });
		await location.getByText(/studio is not configured/).waitFor();
		await page.keyboard.press("Escape");
		await button("QA").last().click();
		await page.getByRole("menuitem", { name: "No project" }).click();
		await button("Work location, This computer").waitFor();
		await button("Choose project").click();
		await page.getByRole("menuitem", { name: "New project" }).click();
		const dialog = page.getByRole("dialog", { name: "New project" });
		await dialog.getByLabel("Project folder", { exact: true }).waitFor();
		await page.keyboard.press("Escape");
		const channel = await fixture.host.runtime.createChannel({ agentId: remote.id });
		await collectPage(page);
		await fixture.open(page, `/channel/${channel.id}`);
		await button("Work location, SSH · studio").waitFor();
		assert.equal(await button("Git actions").count(), 0);
		const heading = page.getByRole("heading", { level: 1 });
		const rename = heading.getByTitle("Rename conversation");
		const title = await heading.innerText();
		await rename.press("Enter");
		const field = page.getByRole("textbox", { name: "Conversation name" });
		await field.fill("Discard this draft");
		await field.press("Escape");
		assert.equal(await heading.innerText(), title);
		assert.ok(await rename.evaluate((el) => el === document.activeElement));
		await page.keyboard.press("Enter");
		await field.fill("Release checklist");
		await field.press("Enter");
		await heading.getByText("Release checklist", { exact: true }).waitFor();
		assert.ok(await rename.evaluate((el) => el === document.activeElement));
		await page.setViewportSize({ width: 320, height: 640 });
		const projectLink = button("Back to QA project");
		const bounds = await projectLink.boundingBox();
		assert.ok(bounds && bounds.width >= 24 && bounds.height >= 24, "Short project names stay easy to tap.");
		await projectLink.click();
		await page.waitForURL(`**/projects/${remote.id}`);
		await collectPage(page);

		await fixture.host.db.updateSettings({ onboardingCompleted: false });
		await fixture.host.db.createProfile({ name: "Researcher" });
		await fixture.open(page);
		const draft = page.getByLabel("Message", { exact: true });
		await draft.fill("My draft for tome");
		await button("Switch profile, current profile tome").click();
		await page.getByRole("menuitem", { name: "Researcher" }).click();
		await button("Choose project").click();
		await page.getByRole("menuitem", { name: "QA" }).click();
		await button("Connect AI").click();
		await button("Skip for now").click();
		await button("Work location, SSH · studio").waitFor();
		assert.equal(await draft.inputValue(), "", "A setup draft stays with its profile");
		await button("Switch profile, current profile Researcher").click();
		await page.getByRole("menuitem", { name: "tome", exact: true }).click();
		await button("Choose project").waitFor();
		assert.equal(await draft.inputValue(), "My draft for tome");
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
async function checkMemoryReconnect(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage();
	page.setDefaultTimeout(6000);
	try {
		let events;
		await page.routeWebSocket("**/ws/events?sequence=1*", (socket) => {
			events = socket;
			socket.connectToServer();
		});
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		await fixture.open(page);
		const openMemory = async () => {
			await page.getByRole("button", { name: "tome menu" }).click();
			await page.getByRole("menuitem", { name: "Memory", exact: true }).click();
		};
		await openMemory();
		const preferences = page.getByRole("textbox", { name: "Saved preferences" });
		await preferences.fill("My local draft.");
		const path = "/api/agents/agent-tome/memory";
		const write = await fixture.request(path, {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "From another device.", revision: null }),
		});
		assert.equal(write.status, 200);
		await events.close();
		await page.getByText(/Memory changed on another device/).waitFor();
		assert.equal(await preferences.inputValue(), "My local draft.");
		assert.ok(await page.getByRole("button", { name: "Save memory" }).isDisabled());
		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		await openMemory();
		await preferences.waitFor();
		assert.equal(await preferences.inputValue(), "From another device.");
		await preferences.fill("Current device edit.");
		const save = page.getByRole("button", { name: "Save memory" });
		await expectActionFailure(page, save, `**${path}`, "Cannot save preferences.");
		assert.equal(await preferences.inputValue(), "Current device edit.");
		await save.click();
		await preferences.waitFor({ state: "hidden" });
		await openMemory();
		await preferences.waitFor();
		assert.equal(await preferences.inputValue(), "Current device edit.");
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}

async function checkWorkspaceScope(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage();
	page.setDefaultTimeout(5000);
	try {
		const { db, runtime } = fixture.host;
		const model = fauxProvider({ provider: "scope-test", models: [{ id: "model", name: "Test model" }] });
		fixture.host.auth.models.setProvider(model.provider);
		model.setResponses([fauxAssistantMessage("Ready")]);
		await db.updateSettings({ onboardingCompleted: true, defaultProvider: "scope-test", defaultModel: "model" });
		assert.deepEqual(
			(await db.listAgents(true)).map((a) => [a.name, a.builtIn]),
			[["tome", true]],
		);
		await db.createProject({ name: "Journal", projectMachine: "" });
		await fixture.open(page, "/");
		const draft = page.getByLabel("Message", { exact: true });
		const starters = page.getByRole("group", { name: "Suggested prompts" });
		await starters.getByRole("button", { name: "Plan my week" }).press("Enter");
		await starters.waitFor({ state: "hidden" });
		assert.match(await draft.inputValue(), /priorities/);
		assert.equal((await runtime.listChannels()).length, 0);
		await draft.fill("");
		await page.getByRole("button", { name: "Choose project" }).click();
		await page.getByRole("menuitem", { name: /Journal/ }).click();
		await starters.getByRole("button", { name: "Walk me through this project" }).click();
		assert.match(await draft.inputValue(), /entry point/);
		assert.equal((await runtime.listChannels()).length, 0);
		await draft.fill("");
		await page.locator("[data-intro=box]").getByRole("button", { name: "Journal" }).click();
		await page.getByRole("menuitem", { name: "No project" }).click();
		await starters.getByRole("button", { name: "Plan my week" }).waitFor();
		const menu = page.getByRole("button", { name: "tome menu" });
		await menu.click();
		await page.getByRole("menuitem", { name: "Agent settings" }).waitFor();
		assert.equal(await page.getByRole("menuitemradio").count(), 0);
		assert.equal(await page.getByRole("menuitem", { name: "New agent" }).count(), 0);
		await page.keyboard.press("Escape");
		const chat = await runtime.createChannel({ agentId: "agent-tome", opening: "Release notes" });
		await collectPage(page);
		await fixture.open(page, "/");
		const message = page.getByLabel("Message", { exact: true });
		await message.waitFor();
		const preferences = page.getByRole("textbox", { name: "Saved preferences" });
		await message.fill("/memory");
		await message.press("Enter");
		await preferences.fill("Use short paragraphs.");
		await page.getByRole("button", { name: "Save memory" }).click();
		await preferences.waitFor({ state: "hidden" });
		assert.equal(await page.locator(".horizon").count(), 0);
		const sidebar = page.locator('[data-surface="sidebar"]');
		await sidebar.getByText("Release notes", { exact: true }).waitFor();
		await sidebar.getByText("Release notes", { exact: true }).click();
		await page.waitForURL(`**/channel/${chat.id}`);
		await page.getByRole("button", { name: "New chat" }).click();
		await page.waitForURL(`${fixture.host.url}/`);
		assert.equal((await runtime.listChannels()).length, 1);
		const post = page.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/api/channels"));
		await message.fill("Draft a brief");
		await message.press("Enter");
		assert.equal((await post).postDataJSON().agentId, "agent-tome");
		await page.waitForURL("**/channel/*");
		await page.setViewportSize({ width: 390, height: 844 });
		await visitPage(page, fixture.host.url);
		await menu.waitFor();
		await menu.click();
		await page.getByRole("menuitem", { name: "Memory", exact: true }).click();
		await preferences.waitFor();
		assert.equal(await preferences.inputValue(), "Use short paragraphs.");
		await page.getByRole("button", { name: "Clear text" }).click();
		await page.getByRole("button", { name: "Save memory" }).click();
		await preferences.waitFor({ state: "hidden" });
		await db.updateAgent("agent-tome", { paused: true });
		await visitPage(page);
		await menu.waitFor();
		await page.getByText("tome is paused", { exact: true }).waitFor();
		assert.equal(await message.isDisabled(), true);
		await menu.click();
		await page.getByRole("menuitem", { name: "Agent settings" }).click();
		await page.getByRole("button", { name: "Resume", exact: true }).click();
		await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
		await collectPage(page);
		await fixture.open(page, "/");
		await message.waitFor();
		assert.equal(await message.isEnabled(), true);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}

async function checkConversationErrors(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage();
	page.setDefaultTimeout(5000);
	try {
		const model = fauxProvider({ provider: "errors", models: [{ id: "test", name: "Local model" }] });
		fixture.host.auth.models.setProvider(model.provider);
		await fixture.host.db.updateSettings({
			onboardingCompleted: true,
			defaultProvider: "errors",
			defaultModel: "test",
		});
		await fixture.host.runtime.createChannel({ agentId: "agent-tome" });
		await fixture.open(page, "/");
		await page.route(/\/api\/channels(?:\/[^/]+)?$/, (route) =>
			route.request().method() === "GET"
				? route.continue()
				: route.fulfill({ status: 409, json: { error: `${route.request().method()} failed` } }),
		);
		const button = (name) => page.getByRole("button", { name, exact: true });
		await button("New chat").click();
		const message = page.getByLabel("Message", { exact: true });
		await message.fill("Keep this draft");
		await message.press("Enter");
		await page.getByText("POST failed", { exact: true }).waitFor();
		assert.equal(await message.inputValue(), "Keep this draft");
		await visitPage(page);
		for (const [action, method] of [
			["Pin conversation", "PATCH"],
			["Delete conversation", "DELETE"],
		]) {
			await page.getByRole("button", { name: /^Actions for / }).click();
			await page.getByRole("menuitem", { name: action }).click();
			if (method === "DELETE") await button("Delete").click();
			await page
				.getByRole("alert")
				.filter({ hasText: `${method} failed` })
				.waitFor();
		}
		assert.equal((await fixture.host.runtime.listChannels()).length, 1);
		await page.unrouteAll();
		const actions = page.getByRole("button", { name: /^Actions for / });
		await actions.click();
		await page.getByRole("menuitem", { name: "Pin conversation" }).click();
		await actions.click();
		await page.getByRole("menuitem", { name: "Unpin conversation" }).waitFor();
		await page.keyboard.press("Escape");
		assert.equal(await page.getByRole("alert").count(), 0);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
async function checkAppService(browser) {
	const { definePlugin } = await import("@tome/server/v1");
	const app = definePlugin({
		name: "local-clock",
		version: "1",
		requires: ["chat"],
		reload: "live",
		start: () => ({ handle: () => false }),
	});
	const fixture = await createTestHost({ webDistDir, appExtensions: [app] });
	const page = await browser.newPage();
	try {
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		await fixture.host.reloadApp(app);
		await fixture.open(page, "/settings/extensions");
		await page.getByRole("heading", { name: "Host plugins", exact: true }).waitFor();
		const voice = page.getByRole("switch", { name: "Enable host plugin Voice", exact: true });
		const disabled = page
			.getByRole("group", { name: "Voice", exact: true })
			.getByText("Off on this host", { exact: true });
		await voice.click({ timeout: 6000 });
		await disabled.waitFor({ timeout: 3000 });
		await visitPage(page);
		await disabled.waitFor({ timeout: 3000 });
		assert.equal(await voice.isChecked(), false);
		await voice.click();
		await disabled.waitFor({ state: "detached" });
		const refreshed = page.waitForResponse((response) => response.url().endsWith("/api/app-services"), {
			timeout: 6000,
		});
		await page.getByText("Application services", { exact: true }).click({ timeout: 6000 });
		await refreshed;
		const services = page.locator("details").filter({ hasText: "local-clock" });
		await services.getByText("Live reload · revision 2", { exact: true }).waitFor({ timeout: 6000 });
		await fixture.host.reloadApp({ ...app, version: "2" });
		await services.getByText("Live reload · revision 3", { exact: true }).waitFor({ timeout: 3000 });
		await assert.rejects(fixture.host.reloadApp({ ...app, version: "bad value" }), /Invalid plugin version/);
		assert.equal(await services.getByText("Live reload · revision 3", { exact: true }).isVisible(), true);
		await services.getByText("Dependencies · chat", { exact: true }).waitFor();
		await services.getByText("Revision 1 · Restart required", { exact: true }).first().waitFor();
		await collectPage(page);
		await page.route("**/api/devices/programs", (route) =>
			route.fulfill({ json: { tailscale: false, cloudflared: false } }),
		);
		await fixture.open(page, "/settings/devices");
		await page.getByRole("heading", { name: "Phone access", exact: true }).waitFor({ timeout: 5000 });
		const sections = page.getByRole("navigation", { name: "Settings sections" });
		const selected = sections.getByRole("button", { name: "Devices", exact: true });
		assert.equal(await selected.getAttribute("aria-current"), "page");
		assert.notEqual(
			await selected.evaluate((button) => getComputedStyle(button).backgroundColor),
			"rgba(0, 0, 0, 0)",
		);
		await page.setViewportSize({ width: 390, height: 800 });
		await sections.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Back to settings" }).click();
		await sections.waitFor();
		await selected.click();
		await sections.waitFor({ state: "hidden" });
		await page.getByRole("link", { name: "Get Tailscale" }).waitFor();
		assert.equal(
			await page.getByRole("link", { name: "Get Tailscale" }).getAttribute("href"),
			"https://tailscale.com/download",
		);
		assert.equal(await page.getByText("Other ways to connect", { exact: true }).count(), 0);
		assert.equal(await page.getByRole("button", { name: "Get pairing code" }).count(), 0);
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
