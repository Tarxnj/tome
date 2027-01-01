import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import assert from "node:assert/strict";
import {
	dragDivider,
	selectPanel,
	expectActionFailure,
	collectPage,
	createTestHost,
	webDistDir,
} from "../../../test/browser/browser-host.mjs";

export async function checkResponsiveNavigation(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		reducedMotion: "reduce",
	});
	page.setDefaultTimeout(4500);
	try {
		const { host } = fixture;
		const models = fauxProvider({
			provider: "studio",
			models: [
				{ id: "model-with-a-long-name", name: "Atlas 4", reasoning: true },
				{ id: "long-form", name: "Detailed", reasoning: true },
			],
		});
		models.models[1].thinkingLevelMap = { off: null, minimal: null, low: null, medium: null };
		host.auth.models.setProvider(models.provider);
		await host.db.updateSettings({
			onboardingCompleted: true,
			defaultProvider: "studio",
			defaultModel: "model-with-a-long-name",
		});
		const project = await host.db.createProject({ name: "Sailboat", projectMachine: "" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		models.setResponses([fauxAssistantMessage("A new plan.")]);
		await host.runtime.sendMessage(chat.id, { content: "Plan the trip" });
		for (let i = 0; i < 80 && (await host.runtime.isChannelRunning(chat.id)); i++)
			await new Promise((resolve) => setTimeout(resolve, 20));
		await page.routeWebSocket(/\/ws\/computers\/.+\/screen/, () => {});
		await fixture.open(page, "/");
		const btn = (name) => page.getByRole("button", { name, exact: true });
		const menu = btn("Open navigation");
		const focused = (control) => control.evaluate((el) => el === document.activeElement);
		const drawer = page.getByRole("complementary", { name: "Threads" });
		const resizeToPhone = async (focusTarget) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await focusTarget.and(page.locator(":focus")).waitFor();
			await drawer.waitFor({ state: "hidden" });
		};
		await menu.waitFor();
		assert.equal(await drawer.count(), 0);
		const byButton = (area, name) => area.getByRole("button", { name, exact: true });
		const mobile = drawer.getByRole("navigation", { name: "Mobile navigation" });
		await menu.tap();
		await byButton(mobile, "Activity").tap();
		await page.waitForURL("**/activity");
		await menu.tap();
		await byButton(mobile, "Chats").tap();
		await drawer.waitFor({ state: "hidden" });
		assert.equal(new URL(page.url()).pathname, "/", "Chats returns to recent work from the Activity page");
		await menu.tap();
		await page.touchscreen.tap(381, 420);
		await drawer.waitFor({ state: "hidden" });
		await menu.tap();
		await byButton(drawer, "Projects").tap();
		await page.waitForURL("**/projects");
		const search = page.getByLabel("Search commands, projects, pages, and conversations");
		await menu.press("Enter");
		await page.keyboard.press("Control+k");
		await search.fill(project.name);
		await search.press("Enter");
		await page.waitForURL(`**/projects/${project.id}`);
		await drawer.waitFor({ state: "hidden" });
		await menu.press("Enter");
		await page.goBack();
		await page.waitForURL("**/projects");
		await drawer.waitFor({ state: "hidden" });
		await menu.press("Enter");
		await page.keyboard.press("Alt+n");
		await page.waitForURL("**/");
		await drawer.waitFor({ state: "hidden" });
		await menu.press("Enter");
		await page.keyboard.press("Alt+n");
		assert.ok(await focused(page.getByLabel("Message", { exact: true })));
		await menu.tap();
		await byButton(drawer, "Search").tap();
		await search.waitFor();
		await search.press("Escape");
		await search.waitFor({ state: "hidden" });
		await menu.tap();
		const filter = drawer.getByLabel("Filter by project");
		await filter.focus();
		assert.ok(
			await filter.evaluate((el) => {
				const label = getComputedStyle(el.labels[0]);
				return label.boxShadow !== "none" || label.outlineStyle !== "none";
			}),
			"The project filter needs a visible focus indicator",
		);
		await filter.selectOption(project.id);
		await drawer.getByRole("button", { name: "Clear project filter for Sailboat" }).tap();
		assert.equal(await filter.inputValue(), "");
		await byButton(drawer, "Home").tap();
		await page.waitForURL("**/");
		await menu.press("Enter");
		assert.equal(await drawer.evaluate((el) => getComputedStyle(el).animationName), "none");
		await byButton(mobile, "More").tap();
		const more = page.getByRole("dialog", { name: "More", exact: true });
		assert.equal(await more.evaluate((el) => getComputedStyle(el).animationName), "none");
		await page.setViewportSize({ width: 1350, height: 880 });
		await more.waitFor({ state: "hidden" });
		assert.ok(await focused(btn("Collapse sidebar")));
		await resizeToPhone(menu);
		await menu.press("Enter");
		await drawer.waitFor();
		assert.equal(await more.count(), 0);
		assert.equal(await page.getByRole("main").count(), 0, "the background is inert");
		assert.equal(await drawer.evaluate((e) => e.contains(document.activeElement)), true);
		await page.keyboard.press("Escape");
		await drawer.waitFor({ state: "hidden" });
		assert.ok(await focused(menu));
		await menu.click();
		assert.equal(
			await btn("Delete conversation").count(),
			0,
			"phone chat rows should not expose destructive controls",
		);
		const actions = drawer.getByRole("button", { name: "Actions for Plan the trip" });
		await actions.click();
		const dialog = page.getByRole("dialog", { name: "Plan the trip" });
		await dialog.waitFor();
		assert.equal(await dialog.evaluate((el) => getComputedStyle(el).animationName), "none");
		await btn("Pin conversation").waitFor();
		await btn("Delete conversation").waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await actions.click();
		await btn("Delete conversation").click();
		const confirmation = page.getByRole("dialog", { name: "Delete conversation?" });
		await confirmation.getByRole("button", { name: "Cancel" }).click();
		await confirmation.waitFor({ state: "hidden" });
		await actions.click();
		await btn("Archive thread").click();
		await dialog.waitFor({ state: "hidden" });
		await drawer.getByText("Archived · 1").click();
		assert.equal((await host.db.getChannel(chat.id)).archived, true);
		await actions.click();
		await btn("Restore thread").click();
		await drawer.getByText("Archived · 1").waitFor({ state: "hidden" });
		assert.ok(!(await host.db.getChannel(chat.id)).archived);
		await dialog.waitFor({ state: "hidden" });
		await drawer.getByRole("button", { name: /^(Unread reply )?Plan the trip/ }).click();
		await page.getByText("A new plan.", { exact: true }).waitFor();
		const previous = page.url();
		const computer = btn("Computer");
		await computer.press("Enter");
		const closePanel = btn("Close computer panel");
		await closePanel.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
		assert.ok(await closePanel.isVisible(), "Cancelling a composition keeps the computer panel open");
		await closePanel.press("Enter");
		await closePanel.waitFor({ state: "hidden" });
		assert.ok(await focused(computer), "Closing a panel restores keyboard focus");
		await menu.press("Enter");
		await byButton(mobile, "Files").press("Enter");
		await menu.press("Enter");
		await page.keyboard.press("Escape");
		await drawer.waitFor({ state: "hidden" });
		assert.ok(await focused(menu));
		await page.keyboard.press("Escape");
		await closePanel.waitFor({ state: "hidden" });
		assert.ok(await focused(menu));
		await menu.click();
		await drawer.getByRole("button", { name: "Settings", exact: true }).click();
		await drawer.waitFor({ state: "hidden" });
		const sections = page.getByRole("navigation", { name: "Settings sections" });
		const up = btn("Back to settings");
		await sections.getByRole("button", { name: "Preferences", exact: true }).click();
		await page.getByLabel("Your name", { exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await sections.waitFor();
		const last = sections.getByRole("button", { name: "Plugins" });
		await last.scrollIntoViewIfNeeded();
		assert.ok(
			await last.evaluate(
				(el) => el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().right <= innerWidth,
			),
		);
		const devices = sections.getByRole("button", { name: "Devices" });
		await devices.click();
		await page.getByRole("heading", { name: "Devices", exact: true }).waitFor();
		await sections.waitFor({ state: "hidden" });
		assert.ok(await up.evaluate((el) => el.getBoundingClientRect().bottom < 64));
		await up.click();
		await sections.waitFor();
		assert.ok(await focused(devices), "Returning to the list restores focus to the selected control");
		await sections.getByRole("button", { name: "Permissions" }).click();
		const safety = page.getByRole("switch", { name: "Ask before acting" });
		assert.match(
			await safety.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby"))?.textContent ?? ""),
			/file edits/,
		);
		const initial = await safety.isChecked();
		await expectActionFailure(page, safety, "**/api/settings", "Could not change safety");
		assert.equal(await safety.isChecked(), initial);
		await safety.click();
		await page.getByRole("switch", { name: "Ask before acting", checked: !initial }).waitFor();
		await page.getByText("Could not change safety").waitFor({ state: "hidden" });
		await up.click();
		await sections.getByRole("button", { name: "Preferences", exact: true }).click();
		const user = page.getByRole("textbox", { name: "Your name", exact: true });
		await user.fill("Rita");
		const save = btn("Save changes");
		await expectActionFailure(page, save, "**/api/settings", "Could not save name");
		assert.equal(await user.inputValue(), "Rita");
		await save.click();
		await btn("Saved").waitFor();
		assert.equal((await host.db.getSettings()).userName, "Rita");
		await btn("Back to settings").click();
		await sections.getByRole("button", { name: "Preferences" }).click();
		const compact = page.getByRole("switch", { name: "Compact spacing" });
		await compact.waitFor();
		const hit = await compact.boundingBox();
		assert.ok(hit && hit.height >= 32 && hit.width >= 36, "settings switches need room to tap");
		await expectActionFailure(page, compact, "**/api/settings", "Could not change spacing");
		assert.equal(await compact.isChecked(), false);
		await compact.press("Space");
		await page.getByRole("switch", { name: "Compact spacing", checked: true }).waitFor();
		await page.getByText("Could not change spacing").waitFor({ state: "hidden" });
		await compact.press("Space");
		await page.getByRole("switch", { name: "Compact spacing", checked: false }).waitFor();
		await btn("Back to settings").click();
		await sections.waitFor();
		await page.setViewportSize({ width: 1350, height: 880 });
		await sections.waitFor();
		await drawer.waitFor({ state: "hidden" });
		await btn("Close settings").click();
		await page.waitForURL(previous);
		await page.getByText("A new plan.", { exact: true }).waitFor();
		await drawer.waitFor();
		await page.getByRole("main").waitFor();
		await menu.waitFor({ state: "hidden" });
		const handle = drawer.getByRole("separator", { name: "Resize sidebar" });
		await handle.evaluate((node) =>
			node.addEventListener(
				"pointerdown",
				(event) => {
					node.addEventListener("pointermove", () => node.releasePointerCapture(event.pointerId), { once: true });
				},
				{ once: true },
			),
		);
		await dragDivider(page, handle, 40);
		assert.equal(
			await handle.getAttribute("aria-valuenow"),
			"254",
			"Losing pointer capture must undo the incomplete resize",
		);
		await dragDivider(page, handle, 60);
		assert.equal(await handle.getAttribute("aria-valuenow"), "314");
		await handle.dblclick();
		assert.equal(await handle.getAttribute("aria-valuenow"), "254");
		const collapse = btn("Collapse sidebar");
		const expand = btn("Show sidebar");
		await collapse.press("Enter");
		assert.ok(await focused(expand));
		await expand.press("Enter");
		assert.ok(await focused(collapse));

		await page.setViewportSize({ width: 1850, height: 880 });
		await computer.press("Enter");
		const tabs = page.locator(".workspace-tabs");
		await tabs.getByRole("button", { name: "Files", pressed: true, exact: true }).waitFor();
		await selectPanel(page, "Activity");
		const divider = page.getByRole("separator", { name: "Resize computer panel" });
		await divider.press("End");
		const wide = await divider.getAttribute("aria-valuenow");
		await page.setViewportSize({ width: 1120, height: 880 });
		await divider.and(page.locator(`:not([aria-valuemax="${wide}"])`)).waitFor();
		await divider.click();
		await page.setViewportSize({ width: 1850, height: 880 });
		await divider.and(page.locator(`[aria-valuemax="${wide}"]`)).waitFor();
		assert.equal(await divider.getAttribute("aria-valuenow"), wide, "A click preserves the preferred width");
		const grip = await divider.boundingBox();
		await divider.hover();
		await page.mouse.down();
		await page.mouse.move(grip.x + 80, grip.y + grip.height / 2, { steps: 4 });
		assert.notEqual(await divider.getAttribute("aria-valuenow"), wide);
		await page.keyboard.press("Escape");
		await page.mouse.up();
		assert.equal(await divider.getAttribute("aria-valuenow"), wide, "Escape only cancels the resize");

		const prompt = page.getByLabel("Message", { exact: true });
		await prompt.fill("Wait for my review");
		const pane = page.locator("[data-workspace-pane]");
		const chatColumn = page.locator("[data-chat-column]");
		const place = async (side) => {
			await tabs.getByLabel("More panels").press("Enter");
			await btn(side).press("Enter");
		};
		await place("Panel above chat");
		await divider.and(page.locator('[aria-orientation="horizontal"]')).waitFor();
		assert.ok((await pane.boundingBox()).y < (await chatColumn.boundingBox()).y);
		const before = Number(await divider.getAttribute("aria-valuenow"));
		await divider.press("ArrowDown");
		assert.equal(Number(await divider.getAttribute("aria-valuenow")), before + 5);
		await place("Panel below chat");
		assert.ok((await pane.boundingBox()).y > (await chatColumn.boundingBox()).y);
		await divider.press("ArrowDown");
		assert.equal(Number(await divider.getAttribute("aria-valuenow")), before);
		await divider.press("Home");
		await tabs.getByLabel("More panels").press("Enter");
		const controls = await tabs.locator("details > div").boundingBox();
		assert.ok(controls.y >= 0 && controls.y + controls.height <= page.viewportSize().height);
		await page.keyboard.press("Escape");
		await btn("Expand chat").press("Enter");
		await pane.waitFor({ state: "hidden" });
		assert.equal(await prompt.inputValue(), "Wait for my review");
		await page.setViewportSize({ width: 390, height: 844 });
		await prompt.waitFor();
		assert.equal(await prompt.inputValue(), "Wait for my review");
		await page.setViewportSize({ width: 1850, height: 880 });
		await btn("Restore panels").press("Enter");
		await pane.waitFor();
		await place("Panel on left");
		await divider.and(page.locator('[aria-orientation="vertical"]')).waitFor();
		assert.ok((await pane.boundingBox()).x < (await chatColumn.boundingBox()).x);
		assert.equal(await divider.getAttribute("aria-valuenow"), wide);
		await place("Panel on right");
		assert.equal(await prompt.inputValue(), "Wait for my review");
		await prompt.fill("");

		await btn("Expand workspace").press("Enter");
		await btn("Split workspace").press("Enter");
		await page.getByLabel("Lower panel").selectOption("files");
		const addPanel = async (action, target) => {
			await btn(action).press("Enter");
			const added = page.getByRole("combobox", { name: /^Panel · / }).and(page.locator(":focus"));
			await added.selectOption(target);
		};
		await addPanel("Split right · Files", "preview");
		const nested = page.getByRole("separator", { name: "Resize nested split" });
		await nested.press("ArrowRight");
		assert.equal(await nested.getAttribute("aria-valuenow"), "55");
		await btn("Move panel · Files").press("Enter");
		const dock = btn("Dock above · Preview");
		await dock.waitFor();
		await resizeToPhone(closePanel);
		await page.setViewportSize({ width: 1850, height: 880 });
		await nested.waitFor();
		assert.equal(await dock.count(), 0, "A mobile layout cancels a pending panel move");
		await addPanel("Split below · Files", "screen");
		assert.ok(await focused(page.getByLabel("Panel · Screen", { exact: true })));
		const moveGroup = btn("Move group · Files, Screen");
		await moveGroup.press("Enter");
		await btn("Side by side").press("Enter");
		const inner = nested.and(page.locator('[aria-orientation="horizontal"]'));
		await inner.press("ArrowDown");
		await btn("Dock right · Preview").press("Enter");
		const panels = page.getByRole("combobox", { name: /^Panel · / });
		assert.deepEqual(await panels.evaluateAll((boxes) => boxes.map((box) => box.value)), [
			"preview",
			"files",
			"screen",
		]);
		assert.equal(await inner.getAttribute("aria-valuenow"), "55");
		await btn("Stack panels").press("Enter");
		await moveGroup.press("Enter");
		await byButton(tabs, "Files").press("Enter");
		assert.equal(
			await page.getByRole("button", { name: /^Dock / }).count(),
			0,
			"Replacing a member cancels the move",
		);
		await selectPanel(page, "Activity");
		await btn("Close panel · Files").press("Enter");
		await btn("Close panel · Screen").press("Enter");
		const survivor = page.getByLabel("Lower panel");
		assert.equal(await survivor.inputValue(), "preview");
		assert.ok(await focused(survivor));
		await btn("Close panel · Preview").press("Enter");
		assert.ok(await focused(btn("Split workspace")));
		await btn("Restore workspace").press("Enter");
		await divider.press("Escape");
		await closePanel.waitFor({ state: "hidden" });
		assert.ok(await focused(computer));
		await computer.press("Enter");
		await divider.focus();
		await resizeToPhone(closePanel);
		assert.ok(await focused(closePanel));
		await page.keyboard.press("Escape");
		await closePanel.waitFor({ state: "hidden" });
		assert.ok(await focused(computer));
		await page.setViewportSize({ width: 1350, height: 880 });
		const desktopMore = byButton(drawer, "More");
		await desktopMore.click();
		await btn("Keyboard shortcuts").click();
		const cheatsheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await cheatsheet.waitFor();
		await page.keyboard.press("Escape");
		await cheatsheet.waitFor({ state: "hidden" });
		await desktopMore.click();
		await btn("Customize layout").click();
		await page.waitForURL("**/settings/layout");
		await btn("Close settings").click();
		await page.waitForURL(previous);
		await byButton(drawer, "Activity").click();
		await page.waitForURL("**/activity");
		await byButton(drawer, "Chat files").click();
		await page.waitForURL("**/files");
		await page.setViewportSize({ width: 880, height: 880 });
		await drawer.waitFor({ state: "hidden" });
		await btn("Show sidebar").click();
		await drawer.waitFor();
		await actions.waitFor();
		const thread = drawer.getByRole("button", { name: /^Plan the trip/ });
		await thread.locator("time").tap();
		await page.waitForURL(previous);
		await page.setViewportSize({ width: 568, height: 240 });
		await menu.tap();
		await actions.tap();
		await dialog.waitFor();
		await btn("Close").tap();
		await dialog.waitFor({ state: "hidden" });
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 320, height: 660 });
		await menu.waitFor();
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await drawer.waitFor({ state: "hidden" });
		await collectPage(page);
		await fixture.open(page, `/channel/${chat.id}`);
		const message = page.getByLabel("Message", { exact: true });
		await message.waitFor();
		await page.evaluate(() => {
			document.documentElement.style.fontSize = "200%";
		});
		assert.ok(
			await message.evaluate(
				(node) => node.clientHeight >= Math.floor(parseFloat(getComputedStyle(node).lineHeight)),
			),
		);
		await message.fill("One line");
		for (const control of [page.getByTitle("Rename conversation"), btn("Thread sidebar"), btn("Send message")]) {
			await control.waitFor();
			assert.ok(
				await control.evaluate((node) => {
					const box = node.getBoundingClientRect();
					return (
						box.width >= 32 &&
						box.left >= 0 &&
						box.right <= innerWidth &&
						node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
					);
				}),
				"The selected control stays reachable with larger text.",
			);
		}
		await menu.tap();
		await byButton(drawer, "Search").tap();
		await search.waitFor();
		await btn("Close search").tap();
		await search.waitFor({ state: "hidden" });
		await collectPage(page);
		await fixture.open(page, "/settings/general");
		await btn("Done").click();
		await page.waitForURL("**/");
		await btn("New chat").click();
		const effort = page.getByRole("button", { name: /Thinking level,/ });
		await effort.waitFor();
		const effortLabel = (await effort.getAttribute("aria-label")).split(", ")[1];
		assert.equal(await effort.innerText(), effortLabel, "A phone shows the selected thinking level in words");
		await effort.click();
		const menuBox = page.getByRole("menu", { name: "Thinking level" });
		await menuBox.waitFor();
		const insideGutter = (el) =>
			el.getBoundingClientRect().left >= 15 && el.getBoundingClientRect().right <= innerWidth - 15;
		assert.ok(await menuBox.evaluate(insideGutter));
		await menuBox.getByRole("menuitemradio", { checked: true }).waitFor();
		await page.keyboard.press("Escape");
		await menuBox.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: /Choose model/ }).tap();
		const picker = page.getByRole("dialog", { name: "Choose model" });
		const item = picker.getByText("model-with-a-long-name", { exact: true });
		await item.waitFor();
		assert.ok(
			await picker.getByLabel("Search models").evaluate((input) => input !== document.activeElement),
			"Opening on touch leaves room to see the list without an automatic keyboard",
		);
		assert.ok(await picker.evaluate(insideGutter));
		await picker.getByRole("button", { pressed: true, name: /Atlas/ }).waitFor();
		assert.ok(await item.evaluate((node) => node.scrollWidth <= node.clientWidth));
		assert.ok(
			await picker.evaluate(
				(node) => node.getBoundingClientRect().right <= innerWidth && node.getBoundingClientRect().left >= 0,
			),
		);
		await picker.getByRole("button", { name: "Close model picker" }).click();
		await picker.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: /Choose model/ }).click();
		await picker.getByRole("button", { name: /Detailed/ }).click();
		await picker.waitFor({ state: "hidden" });
		assert.equal(await effort.innerText(), "High", "Switching chooses a level the new model supports.");
		await effort.click();
		await menuBox.getByRole("menuitemradio", { checked: true, name: /High/ }).waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: /Choose model/ }).click();
		await picker.getByLabel("Search models").fill("no match");
		await picker.getByText(/No models match/).waitFor();
		await picker.getByRole("button", { name: "Manage providers" }).click();
		await page.getByRole("heading", { name: "AI Providers" }).waitFor();
	} finally {
		await collectPage(page);
		await page.close();
		await fixture.dispose();
	}
}
