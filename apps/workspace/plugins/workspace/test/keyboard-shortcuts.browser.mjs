import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { selectPanel, collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

const labels = {
	palette: "Open command palette & global message search",
	newChat: "Start a new conversation",
	terminal: "Toggle the terminal in a conversation",
	shortcuts: "Show keyboard shortcuts",
	home: "Go home",
	settings: "Open settings",
	focusMessage: "Focus message input",
	sendMessage: "Send message",
	followUp: "Send follow-up",
	quote: "Quote selection",
	saveFile: "Save file",
};
const button = (page, name) => page.getByRole("button", { name, exact: true });
const recorder = (page) => page.getByRole("textbox", { name: "Record shortcut", exact: true });
async function edit(page, id) {
	const trigger = button(page, `Change ${labels[id]} shortcut`);
	await trigger.click();
	await recorder(page).waitFor();
	assert.equal(await recorder(page).evaluate((node) => node === document.activeElement), true);
	return trigger;
}
async function assign(page, id, binding) {
	const trigger = await edit(page, id);
	await recorder(page).press(binding);
	await button(page, "Save shortcut").click();
	await recorder(page).waitFor({ state: "hidden" });
	assert.equal(
		await trigger.evaluate((node) => node === document.activeElement),
		true,
		"saving returns focus to the action",
	);
}
async function addSequence(page, id, first, second) {
	await button(page, `Add ${labels[id]} shortcut`).click();
	await recorder(page).press(first);
	await button(page, "Add step").click();
	assert.equal(await button(page, "Save shortcut").isDisabled(), true);
	assert.equal(await recorder(page).evaluate((node) => node === document.activeElement), true);
	await recorder(page).press(second);
	await button(page, "Save shortcut").click();
	await recorder(page).waitFor({ state: "hidden" });
}
async function settings(page, server) {
	await visitPage(page, `${server.url}/settings/shortcuts`);
	await page.getByRole("heading", { name: "Keyboard shortcuts", exact: true }).waitFor();
}
async function settled(page) {
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

export async function checkKeyboardShortcuts({ page, server }) {
	await settings(page, server);
	const trigger = await edit(page, "palette");
	await recorder(page).press("Control+l");
	await page.getByRole("alert").filter({ hasText: "reserved" }).waitFor();
	assert.equal(await button(page, "Save shortcut").isDisabled(), true);
	await recorder(page).press("Alt+n");
	await page.getByRole("alert").filter({ hasText: "Already used by Start a new conversation" }).waitFor();
	assert.equal(await recorder(page).getAttribute("aria-invalid"), "true");
	assert.ok(await recorder(page).getAttribute("aria-describedby"));
	await recorder(page).press("Control+Shift+k");
	assert.equal(await recorder(page).inputValue(), "Ctrl + Shift + K");
	assert.equal(await page.getByRole("dialog", { name: "Command palette" }).count(), 0);
	await recorder(page).press("Tab");
	await page.keyboard.press("Escape");
	await recorder(page).waitFor({ state: "hidden" });
	assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
	assert.equal(
		await button(page, "Restore default shortcuts").isDisabled(),
		true,
		"cancelling never persists a draft",
	);
	await assign(page, "palette", "Control+Shift+k");
	await visitPage(page);
	await button(page, `Reset ${labels.palette} shortcut`).waitFor();
	await page.getByRole("heading", { name: "Keyboard shortcuts", exact: true }).click();
	await page.keyboard.press("Control+k");
	assert.equal(
		await page.getByRole("dialog", { name: "Command palette" }).count(),
		0,
		"the old binding stops dispatching",
	);
	await page.getByRole("heading", { name: "Keyboard shortcuts", exact: true }).click();
	await page.keyboard.press("Control+Shift+k");
	const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
	await palette.waitFor();
	await page.keyboard.press("Escape");
	await palette.waitFor({ state: "hidden" });
	await assign(page, "shortcuts", "Control+Shift+h");
	await page.keyboard.press("Control+Shift+h");
	const help = page.getByRole("dialog", { name: "Keyboard shortcuts", exact: true });
	await help.waitFor();
	await edit(help, "newChat");
	await recorder(help).dispatchEvent("keydown", { key: "Escape", code: "Escape", isComposing: true });
	assert.equal(await recorder(help).isVisible(), true, "IME Escape must not close the recorder or help");
	await recorder(help).press("Escape");
	assert.equal(await help.isVisible(), true, "Escape first cancels recording");
	await page.keyboard.press("Escape");
	await help.waitFor({ state: "hidden" });
	await assign(page, "home", "Control+Shift+e");
	await assign(page, "settings", "Control+Shift+d");
	await assign(page, "focusMessage", "Control+ArrowRight");
	await assign(page, "newChat", "Control+Shift+b");
	await page.keyboard.press("Control+Shift+e");
	await page.waitForURL(`${server.url}/`);
	const message = page.getByRole("textbox", { name: "Message", exact: true });
	await message.waitFor();
	assert.equal(await button(page, "Search").getAttribute("aria-keyshortcuts"), "Control+Shift+K");
	assert.equal(await button(page, "New chat").getAttribute("aria-keyshortcuts"), "Control+Shift+B");
	await page.getByRole("heading").first().click();
	await page.keyboard.press("Control+ArrowRight");
	assert.equal(await message.evaluate((node) => node === document.activeElement), true);
	await message.fill("A draft stays here");
	await message.press("Home");
	await message.press("Control+ArrowRight");
	assert.ok(await message.evaluate((node) => node.selectionStart > 0 && node.selectionStart < node.value.length));
	await message.press("?");
	assert.equal(
		await page.getByRole("dialog", { name: "Keyboard shortcuts" }).count(),
		0,
		"typing question marks never opens help",
	);
	await message.press("Control+Shift+d");
	await page.waitForURL((url) => url.pathname === "/settings");
	await page.getByRole("region", { name: "Settings", exact: true }).waitFor();
	await page.keyboard.press("Control+Shift+b");
	await page.waitForURL(`${server.url}/`);
	await message.waitFor();
	await settings(page, server);
	await button(page, `Disable ${labels.palette} shortcut`).click();
	assert.equal(
		await button(page, `Change ${labels.palette} shortcut`).evaluate((node) => node === document.activeElement),
		true,
	);
	await page.keyboard.press("Control+Shift+k");
	assert.equal(await palette.count(), 0);
	await assign(page, "home", "Control+k");
	await button(page, `Reset ${labels.palette} shortcut`).click();
	await page.getByRole("alert").filter({ hasText: "Already used by Go home" }).waitFor();
	await edit(page, "home");
	await recorder(page).press("Control+Shift+h");
	await button(page, "Cancel").click();
	await recorder(page).waitFor({ state: "hidden" });
	await button(page, `Reset ${labels.home} shortcut`).click();
	await button(page, `Reset ${labels.palette} shortcut`).click();
	await page.keyboard.press("Control+k");
	await palette.waitFor();
	await page.keyboard.press("Escape");
	await palette.waitFor({ state: "hidden" });
	await button(page, "Restore default shortcuts").click();
	await button(page, "Cancel").click();
	assert.equal(await button(page, `Reset ${labels.newChat} shortcut`).count(), 1);
	await button(page, "Restore default shortcuts").click();
	await button(page, "Restore shortcuts").click();
	await page.getByRole("status").filter({ hasText: "Shortcuts restored." }).waitFor();
	assert.equal(await button(page, "Restore default shortcuts").isDisabled(), true);
	assert.equal(
		await button(page, `Change ${labels.palette} shortcut`).evaluate((node) => node === document.activeElement),
		true,
	);
	await assign(page, "palette", "Control+Shift+k");
	await edit(page, "palette");
	await recorder(page).press("Control+Shift+g");
	for (const width of [320, 390, 768, 1024]) {
		await page.setViewportSize({ width, height: 830 });
		await settled(page);
		assert.ok(
			await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
			`shortcut page overflow at ${width}`,
		);
		assert.ok(await recorder(page).evaluate((node) => node.getBoundingClientRect().height >= 44));
	}
	await page.setViewportSize({ width: 390, height: 830 });
	await page.evaluate(() => {
		document.documentElement.style.fontSize = "200%";
	});
	await settled(page);
	assert.ok(
		await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
		"shortcuts contain enlarged text",
	);
	await page.evaluate(() => {
		document.documentElement.style.fontSize = "100%";
	});
	await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
	await recorder(page).focus();
	assert.equal(await recorder(page).evaluate((node) => node === document.activeElement), true);
	await recorder(page).press("Escape");
	await edit(page, "palette");
	await page.getByRole("checkbox", { name: "Use physical keys" }).check();
	await recorder(page).press("Control+Shift+g");
	await button(page, "Add step").click();
	await recorder(page).press("h");
	assert.equal(await recorder(page).inputValue(), "Ctrl + Shift + [KeyG] → [KeyH]");
	await button(page, "Save shortcut").click();
	await visitPage(page);
	const heading = page.getByRole("heading", { name: "Keyboard shortcuts", exact: true });
	await heading.dispatchEvent("keydown", { key: "J", code: "KeyG", ctrlKey: true, shiftKey: true });
	await heading.dispatchEvent("keydown", { key: "é", code: "KeyH" });
	await palette.waitFor();
	await page.keyboard.press("Escape");
	await palette.waitFor({ state: "hidden" });
	await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
	assert.equal(await button(page, `Change ${labels.palette} shortcut`).isVisible(), true);
}

export async function checkShortcutSequences({ page, server, faux }) {
	await settings(page, server);
	const first = "Control+Shift+g";
	const heading = page.getByRole("heading", { name: "Keyboard shortcuts", exact: true });
	const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
	await addSequence(page, "palette", first, "h");
	await button(page, `Add ${labels.palette} shortcut`).click();
	await recorder(page).press("Alt+b");
	await button(page, "Add step").click();
	await button(page, "Remove step").click();
	assert.equal(await recorder(page).inputValue(), "Alt + B");
	await button(page, "Add step").click();
	await recorder(page).press("Escape");
	assert.equal(await button(page, `Reset ${labels.palette} shortcut`).isVisible(), true);
	await button(page, `Add ${labels.palette} shortcut`).click();
	await recorder(page).press("Alt+b");
	await button(page, "Save shortcut").click();
	await edit(page, "settings");
	await recorder(page).press(first);
	assert.equal(await button(page, "Save shortcut").isDisabled(), true, "a single key cannot occupy a prefix");
	await button(page, "Add step").click();
	await recorder(page).press("h");
	assert.equal(await button(page, "Save shortcut").isDisabled(), true, "the whole sequence is already taken");
	await recorder(page).press("s");
	await button(page, "Save shortcut").click();
	await addSequence(page, "sendMessage", "Control+Shift+m", "Control+Shift+i");
	await visitPage(page);
	const find = page.getByRole("searchbox", { name: "Find a shortcut", exact: true });
	await find.fill("open palette");
	await button(page, `Change ${labels.palette} shortcut`).waitFor();
	assert.equal(await button(page, `Change ${labels.terminal} shortcut`).count(), 0);
	await find.fill("ctrl + shift + g → h");
	await button(page, `Remove Ctrl + Shift + G → H from ${labels.palette}`).waitFor();
	assert.equal(await button(page, `Change ${labels.settings} shortcut`).count(), 0);
	await find.press("Enter");
	await recorder(page).waitFor();
	await recorder(page).press("Escape");
	assert.equal(await find.evaluate((node) => node === document.activeElement), true);
	await find.fill("no such action");
	await page.getByText("No matching shortcuts.", { exact: true }).waitFor();
	await find.press("Escape");
	assert.equal(await find.inputValue(), "");
	await button(page, `Change ${labels.terminal} shortcut`).waitFor();
	await heading.click();
	await page.keyboard.press(first);
	await page.keyboard.press("Escape");
	await page.keyboard.press("h");
	await settled(page);
	assert.equal(await palette.count(), 0, "Escape cancels the pending first step");
	await settings(page, server);
	await heading.click();
	await page.keyboard.press(first);
	await page.keyboard.press("j");
	await page.keyboard.press("h");
	assert.equal(await palette.count(), 0, "a different key cancels the pending first step");
	await page.keyboard.press(first);
	await button(page, "Export shortcuts").focus();
	await page.keyboard.press("h");
	assert.equal(await palette.count(), 0, "moving focus cancels the pending first step");
	await heading.click();
	await page.clock.install();
	await page.keyboard.press(first);
	await page.clock.fastForward(1600);
	await page.keyboard.press("h");
	assert.equal(await palette.count(), 0, "an expired first step does not run a command");
	await page.keyboard.press(first);
	await page.evaluate(() =>
		document.activeElement.dispatchEvent(
			new KeyboardEvent("keydown", { key: "h", bubbles: true, isComposing: true }),
		),
	);
	await page.keyboard.press("h");
	await settled(page);
	assert.equal(await palette.count(), 0, "an IME event consumes no command and cancels the sequence");
	await page.keyboard.press(first);
	await page.keyboard.press("h");
	await palette.waitFor();
	await page.keyboard.press("Escape");
	await palette.waitFor({ state: "hidden" });
	await heading.click();
	await page.keyboard.press(first);
	await page.keyboard.press("s");
	await page.waitForURL(`${server.url}/settings`);
	await visitPage(page, `${server.url}/`);
	const search = button(page, "Search");
	await search.waitFor();
	assert.equal(await search.getAttribute("aria-keyshortcuts"), "Control+K Alt+B");
	assert.equal(await search.getAttribute("title"), "Ctrl + K / Ctrl + Shift + G → H / Alt + B");
	assert.equal(await search.locator("kbd").textContent(), "Ctrl+K +2");
	const message = page.getByRole("textbox", { name: "Message", exact: true });
	await message.fill("Typing ");
	await message.press(first);
	await message.press("h");
	assert.equal(await message.inputValue(), "Typing h");
	assert.equal(await palette.count(), 0, "the second letter stayed in the draft");
	await message.press("Control+Shift+m");
	await message.press("i");
	assert.equal(await message.inputValue(), "Typing hi");
	await message.press("Control+Shift+m");
	await message.dispatchEvent("keydown", { key: "i", ctrlKey: true, shiftKey: true, isComposing: true });
	await message.press("Control+Shift+i");
	await settled(page);
	assert.equal(await message.inputValue(), "Typing hi", "composition cancels the pending send");
	assert.equal(faux.state.callCount, 0);
	faux.setResponses([fauxAssistantMessage("Delivered one sequence.")]);
	await message.press("Control+Shift+m");
	await message.press("Control+Shift+i");
	await page.getByText("Delivered one sequence.", { exact: true }).waitFor();
	assert.equal(faux.state.callCount, 1);
	await settings(page, server);
	await button(page, `Remove Ctrl + Shift + G → H from ${labels.palette}`).click();
	await visitPage(page);
	await heading.click();
	await page.keyboard.press(first);
	await page.keyboard.press("h");
	assert.equal(await palette.count(), 0);
	await page.keyboard.press("Alt+b");
	await palette.waitFor();
	await page.keyboard.press("Escape");
	await palette.waitFor({ state: "hidden" });
	await button(page, `Remove Alt + B from ${labels.palette}`).click();
	await page.keyboard.press("Control+k");
	await palette.waitFor();
}

export async function checkShortcutPreferences({ page, server, browser }) {
	await settings(page, server);
	const second = await page.context().newPage();
	try {
		await settings(second, server);
		await assign(page, "palette", "Control+Shift+k");
		await button(second, `Reset ${labels.palette} shortcut`).waitFor();
		await addSequence(page, "palette", "Control+Shift+g", "h");
		const remove = `Remove Ctrl + Shift + G → H from ${labels.palette}`;
		await button(second, remove).click();
		await button(page, remove).waitFor({ state: "hidden" });
		await assign(second, "newChat", "Control+Shift+b");
		await button(page, `Reset ${labels.newChat} shortcut`).waitFor();
		await visitPage(page);
		await button(page, `Reset ${labels.palette} shortcut`).waitFor();
		await button(page, `Reset ${labels.newChat} shortcut`).waitFor();
		await edit(second, "terminal");
		await recorder(second).press("Control+Shift+g");
		await assign(page, "home", "Control+Shift+g");
		await second.getByRole("alert").filter({ hasText: "Already used by Go home" }).waitFor();
		assert.equal(
			await button(second, "Save shortcut").isDisabled(),
			true,
			"a conflict arriving while recording is revalidated",
		);
		await recorder(second).press("Escape");
		await page.evaluate(() => localStorage.setItem("tome.shortcuts.v1.newChat", JSON.stringify("Mod+Shift+K")));
		await second.getByRole("alert").filter({ hasText: "Already used by" }).first().waitFor();
		await second.getByRole("heading", { name: "Keyboard shortcuts", exact: true }).click();
		await second.keyboard.press("Control+Shift+k");
		assert.equal(
			await second.getByRole("dialog", { name: "Command palette" }).count(),
			0,
			"ambiguous stored shortcuts do not dispatch",
		);
		await button(second, `Reset ${labels.newChat} shortcut`).click();
		await visitPage(page);
		await page.getByRole("heading", { name: "Keyboard shortcuts", exact: true }).waitFor();
		await page.keyboard.press("Control+Shift+k");
		await page.getByRole("dialog", { name: "Command palette" }).waitFor();
		await page.keyboard.press("Escape");
		await visitPage(page, `${server.url}/settings/appearance`);
		await page.getByRole("switch", { name: "Sync across my devices", checked: true }).click();
		await page.getByRole("switch", { name: "Sync across my devices", checked: false }).waitFor();
		await page.evaluate(() => {
			localStorage.setItem("tome.shortcuts.v1.palette", "{");
			localStorage.setItem("tome.shortcuts.v1.newChat", JSON.stringify("Mod+L"));
		});
		await settings(page, server);
		await page.keyboard.press("Control+k");
		await page.getByRole("dialog", { name: "Command palette" }).waitFor();
		await page.keyboard.press("Escape");
		await collectPage(second);
	} finally {
		await second.close();
	}

	const isolated = await browser.newContext();
	try {
		const fresh = await isolated.newPage();
		await settings(fresh, server);
		await button(fresh, `Reset ${labels.palette} shortcut`).waitFor();
		await fresh.keyboard.press("Control+Shift+k");
		await closePalette(fresh);
		await assign(fresh, "palette", "Alt+b");
		await page.keyboard.press("Control+k");
		await closePalette(page);
		await visitPage(page, `${server.url}/settings/appearance`);
		await page.getByRole("switch", { name: "Sync across my devices", checked: false }).click();
		await page.getByRole("switch", { name: "Sync across my devices", checked: true }).waitFor();
		await settings(page, server);
		await button(page, `Reset ${labels.palette} shortcut`).waitFor();
		await page.keyboard.press("Alt+b");
		await closePalette(page);
		await button(fresh, "Restore default shortcuts").click();
		await button(fresh, "Restore shortcuts").click();
		await button(page, `Reset ${labels.palette} shortcut`).waitFor({ state: "hidden" });
		assert.equal(
			await button(page, "Restore default shortcuts").isDisabled(),
			true,
			"restoring defaults also clears shortcuts on synchronized devices",
		);
		await collectPage(fresh);
	} finally {
		await isolated.close();
	}

	const denied = await browser.newContext();
	try {
		await denied.addInitScript(() => {
			localStorage.setItem("tome.syncPreferences", "off");
			const original = Storage.prototype.setItem;
			Storage.prototype.setItem = function (key, value) {
				if (key.startsWith("tome.shortcuts.")) throw new DOMException("Denied", "SecurityError");
				return original.call(this, key, value);
			};
		});
		const fresh = await denied.newPage();
		await settings(fresh, server);
		await assign(fresh, "palette", "Control+Shift+k");
		await fresh.getByRole("status").filter({ hasText: "could not save" }).waitFor();
		await fresh.keyboard.press("Control+Shift+k");
		await fresh.getByRole("dialog", { name: "Command palette" }).waitFor();
		await collectPage(fresh);
	} finally {
		await denied.close();
	}

	const mac = await browser.newContext();
	try {
		await mac.addInitScript(() =>
			Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true }),
		);
		const fresh = await mac.newPage();
		await settings(fresh, server);
		await fresh.keyboard.press("Meta+k");
		await fresh.getByRole("dialog", { name: "Command palette" }).waitFor();
		await fresh.keyboard.press("Escape");
		await assign(fresh, "palette", "Meta+Shift+k");
		assert.equal(await fresh.getByText("Cmd + Shift + K", { exact: true }).count(), 1);
		await fresh.keyboard.press("Meta+Shift+k");
		await fresh.getByRole("dialog", { name: "Command palette" }).waitFor();
		await closePalette(fresh);
		await assign(fresh, "palette", "Alt+b");
		await visitPage(fresh, `${server.url}/`);
		const message = fresh.getByRole("textbox", { name: "Message", exact: true });
		await message.fill("Type an Option character");
		const unhandled = await message.evaluate((input) =>
			input.dispatchEvent(
				new KeyboardEvent("keydown", { key: "∫", code: "KeyB", altKey: true, cancelable: true, bubbles: true }),
			),
		);
		assert.equal(unhandled, true, "Option input stays available to the text field on a Mac");
		assert.equal(await fresh.getByRole("dialog", { name: "Command palette" }).count(), 0);
		await collectPage(fresh);
	} finally {
		await mac.close();
	}
}

async function closePalette(page) {
	const dialog = page.getByRole("dialog", { name: "Command palette", exact: true });
	await dialog.locator("input").press("Escape");
	await dialog.waitFor({ state: "hidden" });
}

export async function checkContextualShortcuts({ page, server, faux }) {
	await settings(page, server);
	await assign(page, "palette", "Control+Shift+k");
	await addSequence(page, "palette", "Control+Shift+d", "Control+Shift+h");
	await assign(page, "terminal", "Control+Shift+g");
	await assign(page, "sendMessage", "Control+Shift+m");
	await assign(page, "followUp", "Control+Shift+i");
	await assign(page, "quote", "Alt+Shift+q");
	await assign(page, "saveFile", "Control+Shift+s");
	await addSequence(page, "saveFile", "Control+Shift+d", "Control+Shift+i");
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const agent = await server.db.getAgent("agent-tome", chat.id);
	const path = join(agent.workspaceDir, "shortcut-note.txt");
	await writeFile(path, "Initial note");
	await page.route("**/api/terminals?*", (route) => route.fulfill({ json: [] }));
	let shell;
	const sent = [];
	const typed = Promise.withResolvers();
	await page.routeWebSocket(/\/ws\/computers\/.+\/terminal/, (socket) => {
		shell = socket;
		socket.send(JSON.stringify({ type: "ready" }));
		socket.onMessage((raw) => {
			const message = JSON.parse(String(raw));
			if (message.type === "input") {
				sent.push(message.data);
				if (message.data === "x") typed.resolve();
			}
		});
	});
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const message = page.getByRole("textbox", { name: "Message", exact: true });
	await message.waitFor();
	faux.setResponses([fauxAssistantMessage("A selected passage for quoting.")]);
	await message.fill("Read the note");
	await message.press("Enter");
	assert.equal(await message.inputValue(), "Read the note\n", "remapping Send leaves Enter available for text");
	await message.press("Control+Shift+m");
	await page.getByRole("button", { name: "Copy reply", exact: true }).waitFor();
	assert.equal(faux.state.callCount, 1);
	const held = Promise.withResolvers();
	const acknowledged = Promise.withResolvers();
	const releaseReceipt = Promise.withResolvers();
	const requests = [];
	const endpoint = new URL(`/api/channels/${chat.id}/messages`, server.url).href;
	page.on("request", (request) => {
		if (request.url() === endpoint && request.method() === "POST") requests.push(request);
	});
	await page.route(
		endpoint,
		async (route) => {
			const response = await route.fetch();
			acknowledged.resolve();
			await releaseReceipt.promise;
			await route.fulfill({ response });
		},
		{ times: 1 },
	);
	faux.setResponses([() => held.promise, fauxAssistantMessage("Follow-up handled.")]);
	try {
		await message.fill("Keep this draft");
		await button(page, "Send message").click({ trial: true });
		await message.press("Control+Shift+m");
		await Promise.race([
			acknowledged.promise,
			new Promise((_, reject) =>
				setTimeout(() => reject(new Error("The message was not acknowledged")), 8000).unref(),
			),
		]);
		await button(page, "Stop").waitFor();
		const mode = page.getByRole("button", { name: /^(Steer now|Queue)$/ });
		assert.match(await mode.getAttribute("title"), /Ctrl \+ Shift \+ M/);
		assert.match(await mode.getAttribute("title"), /Ctrl \+ Shift \+ I/);
		await message.fill("Use the alternate follow-up");
		const count = requests.length;
		await message.press("Control+Shift+i");
		await settled(page);
		assert.equal(
			await message.inputValue(),
			"Use the alternate follow-up",
			"an early shortcut preserves the entire new draft",
		);
		assert.equal(requests.length, count, "an early shortcut does not duplicate the previous in-flight send");
		await page
			.getByRole("status")
			.filter({ hasText: /Sending/ })
			.first()
			.waitFor();
		releaseReceipt.resolve();
		await button(page, "Send message").click({ trial: true });
		const posted = page.waitForRequest(`**/api/channels/${chat.id}/messages`);
		await message.press("Control+Shift+i");
		assert.equal((await posted).postDataJSON().delivery, "followUp");
		await page
			.getByRole("region", { name: "Waiting messages", exact: true })
			.getByText("Use the alternate follow-up", { exact: true })
			.waitFor();
	} finally {
		releaseReceipt.resolve();
		held.resolve(fauxAssistantMessage("Work complete."));
	}
	await page.getByText("Follow-up handled.", { exact: true }).waitFor();
	await message.fill("");
	const prose = page.locator("[data-reply-prose]").first();
	await prose.evaluate((node) => {
		const range = document.createRange();
		range.selectNodeContents(node);
		getSelection().removeAllRanges();
		getSelection().addRange(range);
	});
	const quote = button(page, "Quote selection");
	await quote.waitFor();
	assert.equal(await quote.getAttribute("aria-keyshortcuts"), "Alt+Shift+Q");
	await page.keyboard.press("Alt+Shift+q");
	await quote.waitFor({ state: "hidden" });
	assert.match(await message.inputValue(), /> A selected passage for quoting\./);
	await message.fill("Typing stays local");
	await message.dispatchEvent("keydown", { key: "m", ctrlKey: true, shiftKey: true, isComposing: true });
	assert.equal(await message.inputValue(), "Typing stays local", "composition does not submit");
	await message.press("Control+Shift+g");
	await page.getByText("Interactive shell ready", { exact: true }).waitFor();
	assert.ok(shell);
	const term = page.locator(".xterm-helper-textarea");
	await term.press("x");
	await Promise.race([
		typed.promise,
		new Promise((_, reject) => setTimeout(() => reject(new Error("Terminal input was not received")), 3000).unref()),
	]);
	assert.ok(sent.includes("x"), "ordinary terminal keys reach the local scripted socket");
	const before = sent.length;
	await term.dispatchEvent("keydown", {
		key: "K",
		code: "KeyK",
		ctrlKey: true,
		shiftKey: true,
		repeat: true,
		cancelable: true,
	});
	await settled(page);
	assert.equal(sent.length, before, "held local command bindings stay out of terminal input");
	await term.press("Control+Shift+k");
	await page.getByRole("dialog", { name: "Command palette" }).waitFor();
	assert.equal(sent.length, before, "local command bindings are not sent to the terminal");
	await closePalette(page);
	await term.press("Control+Shift+d");
	await term.press("Control+Shift+h");
	await page.getByRole("dialog", { name: "Command palette" }).waitFor();
	assert.equal(sent.length, before, "neither step of a local command reaches the terminal");
	await closePalette(page);
	await message.focus();
	await message.press("Control+Shift+g");
	await page.getByText("Interactive shell ready", { exact: true }).waitFor({ state: "hidden" });
	await button(page, "Computer").click();
	await selectPanel(page, "Files");
	await page.getByRole("button", { name: /shortcut-note\.txt/ }).click();
	await button(page, "Edit file").click();
	const editor = page.getByRole("textbox", { name: "File text", exact: true });
	await editor.fill("Saved through the remapped shortcut");
	await editor.press("Control+Shift+k");
	assert.equal(
		await page.getByRole("dialog", { name: "Command palette" }).count(),
		0,
		"global commands respect the editor dialog",
	);
	await editor.press("Control+Shift+s");
	await editor.waitFor({ state: "hidden" });
	assert.equal(await readFile(path, "utf8"), "Saved through the remapped shortcut");
	await button(page, "Edit file").click();
	await editor.fill("Saved through a sequence");
	await editor.press("Control+Shift+d");
	await editor.press("Control+Shift+i");
	await editor.waitFor({ state: "hidden" });
	assert.equal(await readFile(path, "utf8"), "Saved through a sequence");
	const screenReady = Promise.withResolvers();
	const remoteKeys = [];
	await page.routeWebSocket(/\/ws\/computers\/.+\/screen/, (socket) => {
		socket.onMessage((raw) => {
			const msg = JSON.parse(String(raw));
			if (msg.type === "key") remoteKeys.push(msg.key);
		});
		screenReady.resolve(socket);
	});
	await selectPanel(page, "Screen");
	const screen = await screenReady.promise;
	const state = {
		...server.computer.getStatus("agent-tome", "/"),
		browserStatus: "ready",
		browserAvailable: true,
		browserRunning: true,
		holder: "human",
		currentUrl: "about:blank",
	};
	screen.send(JSON.stringify({ type: "status", state }));
	const picture = await page.evaluate(() => document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]);
	screen.send(JSON.stringify({ type: "frame", data: picture, url: "about:blank" }));
	const canvas = page.getByLabel("Browser screen", { exact: true });
	await canvas.waitFor();
	await page.locator('canvas[tabindex="0"]').waitFor();
	await canvas.dispatchEvent("keydown", {
		key: "K",
		code: "KeyK",
		ctrlKey: true,
		shiftKey: true,
		repeat: true,
		cancelable: true,
	});
	await settled(page);
	assert.equal(
		remoteKeys.some((key) => key.toLowerCase() === "k"),
		false,
		"held local bindings stay out of embedded browser input",
	);
	await canvas.press("Control+Shift+k");
	await page.getByRole("dialog", { name: "Command palette" }).waitFor();
	assert.equal(
		remoteKeys.some((key) => key.toLowerCase() === "k"),
		false,
		"a local remapped command is not forwarded to the embedded browser",
	);
	await closePalette(page);
	await canvas.press("Control+Shift+d");
	await canvas.press("Control+Shift+h");
	await page.getByRole("dialog", { name: "Command palette" }).waitFor();
	assert.equal(
		remoteKeys.some((key) => ["d", "h"].includes(key.toLowerCase())),
		false,
		"local sequences stay off the remote keyboard",
	);
	await closePalette(page);
	await canvas.press("Control+k");
	await settled(page);
	assert.equal(await page.getByRole("dialog", { name: "Command palette" }).count(), 0);
	assert.ok(
		remoteKeys.some((key) => key.toLowerCase() === "k"),
		"the previous local command is available to the embedded browser",
	);
}

export async function checkShortcutApprovals({ page, server, faux }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	const agent = await server.db.getAgent("agent-tome", chat.id);
	await writeFile(join(agent.workspaceDir, "approval-note.txt"), "A local test note");
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "approval-note.txt" }, { id: "shortcut-read" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Approved shortcut read."),
	]);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await server.runtime.sendMessage(chat.id, { content: "Read the local note." });
	const allow = page.getByRole("button", { name: /Allow once/ });
	await allow.waitFor();
	const requests = [];
	page.on("request", (request) => {
		if (/\/api\/approvals\/.+\/decide/.test(request.url())) requests.push(request);
	});
	const draft = page.getByRole("textbox", { name: "Message", exact: true });
	await draft.press("4");
	assert.equal(await draft.inputValue(), "4");
	await allow.press("2");
	await allow.dispatchEvent("keydown", { key: "1", isComposing: true });
	await allow.dispatchEvent("keydown", { key: "1", repeat: true });
	await allow.evaluate((node) => {
		const event = new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true });
		event.preventDefault();
		node.dispatchEvent(event);
	});
	await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "1" })));
	await settled(page);
	assert.equal(
		requests.length,
		0,
		"typing, expanded-only options, IME, repeats, consumed and unfocused events do not approve",
	);
	await allow.press("1");
	await page.getByText("Approved shortcut read.", { exact: true }).waitFor();
	assert.equal(requests.length, 1);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "approval-note.txt" }, { id: "shortcut-decline" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Declined shortcut read."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Request another read." });
	const decline = page.getByRole("button", { name: /Decline/ });
	await decline.waitFor();
	await decline.press("4");
	await page.getByText("Declined shortcut read.", { exact: true }).waitFor();
	assert.equal(requests.at(-1).postDataJSON().decision, "deny");
}
