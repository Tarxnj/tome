import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { visitPage, createTomeServer, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkManagedShortcuts({ page, dataDir }) {
	const policyFile = join(dataDir, "settings.json");
	const shortcutsFile = join(dataDir, "shortcuts.json");
	const write = (locks) =>
		writeFile(
			policyFile,
			JSON.stringify({
				version: 1,
				label: "Engineering",
				scopes: { shortcuts: { locks }, workspace: { locks: { askFirst: true } } },
			}),
		);
	await write({ palette: "Alt+G" });
	await writeFile(shortcutsFile, JSON.stringify({ version: 1, bindings: { newChat: "Alt+B" } }));
	const host = await createTomeServer({
		port: 0,
		dataDir: join(dataDir, "other"),
		webDistDir,
		policyFile,
		shortcutsFile,
	});
	const button = (name) => page.getByRole("button", { name, exact: true });
	const region = page.getByRole("region", { name: "Settings", exact: true });
	const upload = async (bindings) => {
		const chooser = page.waitForEvent("filechooser");
		await button("Import shortcuts").click();
		await (await chooser).setFiles({
			name: "keys.json",
			mimeType: "application/json",
			buffer: Buffer.from(JSON.stringify({ version: 1, bindings })),
		});
	};
	const read = async () => {
		const download = page.waitForEvent("download");
		await button("Export shortcuts").click();
		const file = await download;
		assert.equal(file.suggestedFilename(), "tome-shortcuts.json");
		return JSON.parse(await readFile(await file.path(), "utf8"));
	};
	try {
		await visitPage(page, `${host.url}/settings/shortcuts`);
		await region.getByText("Managed by Engineering").first().waitFor();
		assert.equal(await button("Change Open command palette & global message search shortcut").count(), 0);
		assert.equal(await button("Restore default shortcuts").isDisabled(), true);
		assert.deepEqual(await read(), { version: 1, bindings: {} });
		const rejected = page.getByRole("alert").filter({ hasText: "No shortcuts changed" });
		await page.getByLabel("Import shortcuts", { exact: true }).setInputFiles({
			name: "broken.json",
			mimeType: "application/json",
			buffer: Buffer.from("{"),
		});
		await rejected.waitFor();
		await upload({ home: 123 });
		await page.getByText("Invalid shortcut", { exact: true }).waitFor();
		await button("Cancel").click();
		await upload({ home: "Alt+U" });
		await button("Apply shortcuts").waitFor();
		const peer = await page.context().newPage();
		try {
			await peer.goto(page.url());
			const change = (clear) =>
				peer.evaluate((remove) => {
					const key = "tome.shortcuts.v1.terminal";
					if (remove) localStorage.removeItem(key);
					else localStorage.setItem(key, "null");
				}, clear);
			await change(false);
			await button("Reset Toggle the terminal in a conversation shortcut").waitFor();
			await button("Apply shortcuts").click();
			assert.deepEqual(await read(), { version: 1, bindings: { terminal: null } });
			await page.getByRole("alert").filter({ hasText: "Shortcuts changed during review." }).waitFor();
			await change(true);
			await button("Reset Toggle the terminal in a conversation shortcut").waitFor({ state: "hidden" });
		} finally {
			await peer.close();
		}
		for (const values of [
			{ home: "Alt+B" },
			{ palette: null },
			{ home: "Ctrl+L" },
			{ hidden: null },
			{ home: "Alt+G" },
		]) {
			await upload(values);
			await rejected.waitFor();
			assert.deepEqual(await read(), { version: 1, bindings: {} });
		}
		const mixed = {
			home: ["Mod+[KeyA]", "Alt+[KeyM]"],
			settings: "Alt+G",
			palette: null,
			terminal: ["Alt+D", "Alt+[KeyD]"],
			saveFile: "Mod+[Bogus]",
			quote: "Alt+Y",
		};
		const selected = (name) => page.getByRole("checkbox", { name, exact: true });
		await upload(mixed);
		await page.getByText("Duplicate shortcut", { exact: true }).waitFor();
		await page.getByText("Invalid shortcut", { exact: true }).waitFor();
		await page.getByText(/Blocked by Open command palette/).waitFor();
		assert.ok(await selected("Open settings").isDisabled());
		const locked = selected("Open command palette & global message search");
		assert.ok(await locked.isDisabled());
		assert.match(await page.getByRole("listitem").filter({ has: locked }).innerText(), /Not assigned/);
		assert.ok(await selected("Go home").isChecked());
		await button("Cancel").press("Enter");
		assert.deepEqual(await read(), { version: 1, bindings: {} });
		await upload(mixed);
		await selected("Quote selection").uncheck();
		await button("Apply shortcuts").click();
		await visitPage(page);
		await button("Reset Go home shortcut").waitFor();
		assert.deepEqual(await read(), { version: 1, bindings: { home: mixed.home } });
		const physical = (key, code, options) =>
			page.getByRole("heading", { name: "Keyboard shortcuts" }).dispatchEvent("keydown", { key, code, ...options });
		await physical("g", "KeyM", { altKey: true });
		const managedPalette = page.getByRole("dialog", { name: "Command palette" });
		await managedPalette.waitFor();
		await page.keyboard.press("Escape");
		await managedPalette.waitFor({ state: "hidden" });
		const find = page.getByRole("searchbox", { name: "Find a shortcut" });
		await find.fill("Go home");
		await find.press("Control+a");
		assert.equal(await find.evaluate((node) => node.selectionEnd - node.selectionStart), 7);
		await find.fill("");
		await physical("q", "KeyA", { ctrlKey: true, isComposing: true });
		await physical("q", "KeyA", { ctrlKey: true, repeat: true });
		assert.ok(page.url().endsWith("/settings/shortcuts"));
		const navigations = [];
		const count = (frame) => {
			if (frame.url() === `${host.url}/`) navigations.push(frame.url());
		};
		page.on("framenavigated", count);
		await physical("q", "KeyA", { ctrlKey: true });
		await page.waitForURL(`${host.url}/`);
		page.off("framenavigated", count);
		assert.equal(navigations.length, 1);
		await visitPage(page, `${host.url}/settings/shortcuts`);
		await button("Reset Go home shortcut").click();
		await upload({ home: "Alt+R" });
		await button("Cancel").click();
		assert.equal(await button("Apply shortcuts").count(), 0);
		assert.deepEqual(await read(), { version: 1, bindings: {} });
		await upload({ home: "Alt+U", terminal: null });
		await button("Apply shortcuts").waitFor();
		assert.deepEqual(await read(), { version: 1, bindings: {} });
		await button("Apply shortcuts").click();
		await visitPage(page);
		await button("Reset Go home shortcut").waitFor();
		assert.deepEqual(await read(), { version: 1, bindings: { home: "Alt+U", terminal: null } });
		await page.getByRole("heading", { name: "Keyboard shortcuts" }).click();
		await page.keyboard.press("Alt+g");
		const palette = page.getByRole("dialog", { name: "Command palette" });
		await palette.waitFor();
		await page.keyboard.press("Escape");
		await palette.waitFor({ state: "hidden" });
		// A policy can change while the person reviews a valid file.
		await upload({ home: "Alt+U" });
		await button("Apply shortcuts").waitFor();
		await write({ palette: "Alt+U" });
		await button("Reload managed settings").click();
		await page
			.getByText(/Blocked by Open command palette/)
			.last()
			.waitFor();
		await rejected.waitFor();
		assert.ok(await button("Apply shortcuts").isDisabled());
		await button("Cancel").click();
		assert.deepEqual(await read(), { version: 1, bindings: { home: "Alt+U", terminal: null } });
		await page.getByRole("heading", { name: "Keyboard shortcuts" }).click();
		await page.keyboard.press("Alt+u");
		await palette.waitFor();
		await page.keyboard.press("Escape");
		await palette.waitFor({ state: "hidden" });
		assert.ok(page.url().endsWith("/settings/shortcuts"));
		await write({});
		await button("Reload managed settings").click();
		await button("Change Open command palette & global message search shortcut").waitFor();
		await page.keyboard.press("Alt+u");
		await page.waitForURL(`${host.url}/`);
		await visitPage(page, `${host.url}/settings/permissions`);
		const ask = page.getByRole("switch", { name: "Ask before acting" });
		await ask.waitFor();
		assert.ok(await ask.isDisabled());
		assert.equal(await ask.getAttribute("aria-checked"), "true");
		await writeFile(shortcutsFile, JSON.stringify({ version: 1, bindings: { newChat: ["Alt+B", "Mod+Shift+G N"] } }));
		await write({ palette: ["Alt+G", "Mod+Shift+G P"] });
		await visitPage(page, `${host.url}/settings/shortcuts`);
		await button("Reload managed settings").click();
		await region.getByText("Ctrl + Shift + G → P", { exact: true }).waitFor();
		await region.getByText("Ctrl + Shift + G → N", { exact: true }).waitFor();
		assert.equal(await button("Add Open command palette & global message search shortcut").count(), 0);
		assert.equal(await button("Remove Alt + G from Open command palette & global message search").count(), 0);
		for (const home of [
			["Alt+U", "Mod+Shift+G"],
			["Alt+U", "Ctrl+Shift+G P"],
			["Alt+U", "Meta+Shift+G N"],
		]) {
			await upload({ home });
			await rejected.waitFor();
			assert.deepEqual(await read(), { version: 1, bindings: { home: "Alt+U", terminal: null } });
		}
		const choices = { home: ["Alt+U", "Mod+Shift+G H"] };
		await upload(choices);
		await region.getByText("Alt + U / Ctrl + Shift + G → H", { exact: true }).waitFor();
		await button("Apply shortcuts").click();
		await visitPage(page);
		await button("Reset Go home shortcut").waitFor();
		assert.deepEqual(await read(), { version: 1, bindings: choices });
		await button("Change Open settings shortcut").click();
		const recorder = page.getByRole("textbox", { name: "Record shortcut" });
		await recorder.press("Alt+h");
		await write({ palette: ["Alt+U", "Mod+Shift+G P"], settings: ["Alt+Y", "Mod+Shift+G S"] });
		await button("Reload managed settings").click();
		await page.getByText(/Blocked by Open command palette/).waitFor();
		await recorder.waitFor({ state: "hidden" });
		assert.equal(await button("Change Open settings shortcut").count(), 0);
		assert.deepEqual(await read(), { version: 1, bindings: choices });
		await button("Add Go home shortcut").click();
		await recorder.press("Alt+h");
		await button("Save shortcut").click();
		assert.deepEqual(await read(), { version: 1, bindings: { home: [...choices.home, "Alt+H"] } });
		await button("Remove Alt + H from Go home").click();
		assert.deepEqual(await read(), { version: 1, bindings: choices });
		await page.getByRole("heading", { name: "Keyboard shortcuts" }).click();
		await page.keyboard.press("Control+Shift+g");
		await page.keyboard.press("p");
		await palette.waitFor();
		await page.keyboard.press("Escape");
		await palette.waitFor({ state: "hidden" });
		await page.getByRole("heading", { name: "Keyboard shortcuts" }).click();
		await page.keyboard.press("Control+Shift+g");
		await page.keyboard.press("h");
		await page.waitForURL(`${host.url}/`);
	} finally {
		await host.close();
	}
}
