import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkThemes({ page, server, faux }) {
	const context = await page
		.context()
		.browser()
		.newContext({ viewport: { width: 1320, height: 900 } });
	try {
		const tab = await context.newPage();
		tab.setDefaultTimeout(6500);
		const button = (name) => tab.getByRole("button", { name, exact: true });
		const message = tab.getByLabel("Message", { exact: true });
		const setting = async (name) => tab.evaluate((name) => document.documentElement.dataset[name], name);
		const appearance = `${server.url}/settings/appearance`;
		const file = fileURLToPath(new URL("./fixtures/custom-theme.json", import.meta.url));
		const palette = JSON.parse(await readFile(file, "utf8"));
		await visitPage(tab, server.url);
		await message.waitFor();
		assert.equal(await setting("wallpaper"), "Plain");
		await visitPage(tab, appearance);
		const picker = tab.getByRole("group", { name: "Built-in themes" });
		await picker.waitFor();
		assert.equal(await picker.getByRole("button").count(), 2);
		assert.equal(await button("Black").getAttribute("aria-pressed"), "true");
		await button("Nocturne").click();
		assert.equal(await button("Nocturne").getAttribute("aria-pressed"), "true");
		const [themeDownload] = await Promise.all([tab.waitForEvent("download"), button("Export theme").click()]);
		const exported = JSON.parse(await readFile(await themeDownload.path(), "utf8"));
		assert.equal(exported.wallpaper, "Nocturne");
		assert.equal(exported.theme, "dark");
		await visitPage(tab, server.url);
		const canvas = tab.locator(".workspace-surface > .chat-scene canvas");
		const sample = () =>
			canvas.evaluate((element) => {
				const copy = document.createElement("canvas");
				copy.width = 96;
				copy.height = 64;
				copy.getContext("2d").drawImage(element, 0, 0, 96, 64);
				return copy.toDataURL();
			});
		const moving = async () => {
			const frame = await sample();
			await tab.waitForTimeout(340);
			return frame !== (await sample());
		};
		await canvas.waitFor();
		assert.equal(await setting("wallpaper"), "Nocturne");
		assert.ok(await moving());
		await tab.emulateMedia({ reducedMotion: "reduce" });
		await tab.waitForTimeout(120);
		assert.equal(await moving(), false);
		await tab.emulateMedia({ reducedMotion: "no-preference" });
		assert.ok(await moving());
		await visitPage(tab, appearance);
		await button("Still").click();
		await visitPage(tab, server.url);
		await canvas.waitFor();
		await tab.waitForTimeout(120);
		assert.equal(await moving(), false);
		await visitPage(tab, appearance);
		await button("Black").click();
		await tab.locator(".workspace-surface > .chat-scene").waitFor({ state: "detached" });
		await tab.getByLabel("Theme file").setInputFiles(file);
		await button("Remove Twilight").waitFor();
		await visitPage(tab);
		await button("Remove Twilight").waitFor();
		assert.equal(await setting("motion"), "Drift");
		assert.equal(await setting("chatFont"), "Serif");
		assert.equal(await setting("bubbles"), "Both");
		const animation = () =>
			tab.locator(".chat-preview .chat-scene").evaluate((node) => getComputedStyle(node, "::before").animationName);
		assert.equal(await animation(), "wallpaper-drift");
		await tab.emulateMedia({ reducedMotion: "reduce" });
		assert.equal(await animation(), "none");
		await tab.emulateMedia({ reducedMotion: "no-preference" });
		const [download] = await Promise.all([tab.waitForEvent("download"), button("Export theme").click()]);
		const fileData = JSON.parse(await readFile(await download.path(), "utf8"));
		assert.deepEqual(fileData, {
			...palette,
			textSize: "Regular",
			readingWidth: "Standard",
			chatVisibility: 65,
			chatBlur: 1,
		});
		await button("Glow").click();
		assert.equal(await animation(), "wallpaper-glow");
		const audioErrors = [];
		const hearError = (e) => audioErrors.push(e.message);
		tab.on("pageerror", hearError);
		await tab.evaluate(() => {
			window.AudioContext = class {
				state = "suspended";
				resume() {
					return new Promise(() => {});
				}
				close() {
					document.body.dataset.audioClosed = "yes";
					return Promise.reject(new Error("Failed to close the audio output."));
				}
			};
		});
		await button("Chime").click();
		assert.equal(await setting("replySound"), "Chime");
		await tab.getByRole("status").filter({ hasText: "Sound is unavailable" }).waitFor();
		assert.equal(await tab.evaluate(() => document.body.dataset.audioClosed), "yes");
		await tab.getByRole("group", { name: "Reply sound" }).getByRole("button", { name: "Off", exact: true }).click();
		assert.equal(await setting("replySound"), "Off");
		await tab.getByRole("status").filter({ hasText: "Sound is unavailable" }).waitFor({ state: "hidden" });
		await button("Reset appearance").click();
		await tab.evaluate(() => {
			window.AudioContext = class {
				constructor() {
					throw new DOMException("Sound is unavailable.", "NotSupportedError");
				}
			};
		});
		await button("Chime").click();
		await button("Reset appearance").click();
		tab.off("pageerror", hearError);
		assert.deepEqual(audioErrors, []);
		assert.equal(await setting("replySound"), "Off");
		assert.equal(await setting("motion"), "Drift");
		assert.equal(await setting("wallpaper"), "Plain");
		await visitPage(tab, appearance);
		await button("Nocturne").click();
		const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const url = `${server.url}/channel/${chat.id}`;
		await visitPage(tab, url);
		await tab.locator(".conversation-wallpaper canvas.nocturne").waitFor();
		await visitPage(tab, appearance);
		await tab.locator(".workspace-surface[data-page=settings] > .chat-scene canvas.nocturne").waitFor();
		assert.equal(
			await tab.locator("[data-surface=navigation]").evaluate((el) => getComputedStyle(el).backgroundColor),
			"rgba(0, 0, 0, 0)",
		);
		const visibility = tab.getByRole("slider", { name: "Workspace visibility" });
		const blur = tab.getByRole("slider", { name: "Workspace blur" });
		await visibility.press("Home");
		assert.equal(await tab.locator(".chat-preview .chat-scene").count(), 0);
		assert.equal(await tab.locator(".workspace-surface > .chat-scene").count(), 0);
		await visibility.press("End");
		await blur.press("Home");
		await blur.press("ArrowRight");
		await blur.press("ArrowRight");
		await visitPage(tab, url);
		const scene = tab.locator(".conversation-wallpaper .chat-scene");
		await scene.locator("canvas.nocturne").waitFor();
		await tab.setViewportSize({ width: 375, height: 740 });
		await tab.waitForFunction(() => document.querySelector("canvas.nocturne")?.width <= 750);
		assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await message.fill("Keep this draft while I check the workspace.");
		await button("Computer").click();
		await tab.locator(".workspace-tabs").waitFor();
		assert.equal(await message.isVisible(), false, "A phone workspace must cover the conversation");
		await tab.setViewportSize({ width: 1320, height: 900 });
		await message.waitFor();
		await button("Expand workspace").click();
		assert.equal(await message.isVisible(), false, "An expanded workspace must cover the conversation");
		await button("Restore workspace").click();
		await message.waitFor();
		await tab
			.locator(".workspace-tabs")
			.getByRole("button", { name: /^Close / })
			.click();
		assert.equal(await message.inputValue(), "Keep this draft while I check the workspace.");
		await message.fill("");
		assert.equal(await scene.evaluate((node) => getComputedStyle(node).filter), "blur(2px)");
		assert.equal(await message.evaluate((node) => getComputedStyle(node).filter), "none");
		await visitPage(tab, appearance);
		await button("Still").click();
		await button("Black").click();
		assert.equal(await setting("bubbles"), "Classic");
		await button("Chime").click();
		await visitPage(tab, `${server.url}/settings/extensions`);
		await tab
			.getByLabel("Workspace module file")
			.setInputFiles(fileURLToPath(new URL("./fixtures/tide.mjs", import.meta.url)));
		await button("Trust and install").click();
		await visitPage(tab, url);
		await scene.locator('[data-tide="chat"]').waitFor();
		assert.equal(await scene.evaluate((node) => getComputedStyle(node).filter), "blur(2px)");
		const command = async (text) => {
			await message.fill(text);
			await message.press("Enter");
		};
		await command("/tide");
		await tab.waitForFunction(() => document.documentElement.dataset.wallpaper === "Gradient");
		assert.equal(await setting("wallpaper"), "Gradient");
		await command("/tide");
		await command("/tide off");
		await tab.waitForFunction(() => document.documentElement.dataset.wallpaper === "Plain");
		assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
		await command("/tide");
		await tab.waitForFunction(() => document.documentElement.dataset.wallpaper === "Gradient");
		const release = Promise.withResolvers();
		const before = faux.state.callCount;
		await tab.evaluate(() => {
			const start = OscillatorNode.prototype.start;
			window.notes = 0;
			OscillatorNode.prototype.start = function (...args) {
				window.notes++;
				return start.apply(this, args);
			};
		});
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("read", { path: "unknown.md" }, { id: "read-tool" })], {
				stopReason: "toolUse",
			}),
			async () => {
				await release.promise;
				return fauxAssistantMessage("I couldn’t find that file.");
			},
		]);
		await message.fill("Find my notes");
		await tab.getByText("3 words in this draft").waitFor();
		await button("Send message").click();
		try {
			await tab.getByText("Working on your request", { exact: true }).waitFor();
			await tab.locator('[data-tide="chat"][data-running="true"]').waitFor({ state: "attached" });
			await command("/tide off");
			await tab.waitForFunction(() => document.documentElement.dataset.wallpaper === "Plain");
			await command("/tide");
			await tab.waitForFunction(() => document.documentElement.dataset.wallpaper === "Gradient");
			assert.equal(await tab.evaluate(() => window.notes), 0);
		} finally {
			release.resolve();
		}
		await tab
			.getByRole("region", { name: "Tide reply" })
			.getByText(/find that file/)
			.waitFor();
		await tab.locator('[aria-label="Tool · read"]').waitFor();
		await tab.waitForFunction(() => window.notes === 1);
		await tab.locator('[data-tide="chat"][data-running="false"][data-completed]').waitFor({ state: "attached" });
		const detail = await server.runtime.getChannelDetail(chat.id);
		assert.equal(detail.messages.filter((m) => m.role === "user").length, 1);
		assert.equal(faux.state.callCount, before + 2);
		await tab.setViewportSize({ width: 375, height: 812 });
		await visitPage(tab);
		await tab.locator('[aria-label="Tool · read"]').waitFor();
		assert.equal(await tab.locator('[data-tide="chat"][data-completed]').count(), 0);
		assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await command("/theme");
		await tab.getByRole("heading", { name: "Appearance" }).waitFor();
		assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await collectPage(tab);
	} finally {
		await context.close();
	}
}
