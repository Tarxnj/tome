import assert from "node:assert/strict";
import { clickToReload, collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

async function chooseFile(page, name, file) {
	const [chooser] = await Promise.all([
		page.waitForEvent("filechooser"),
		page.getByRole("button", { name, exact: true }).click(),
	]);
	await chooser.setFiles(file);
}

export async function checkAppearance(page, server) {
	const path = `${server.url}/settings/appearance`;
	const where = `${server.url}/api/settings`;
	const mode = (name) => page.getByRole("group", { name: "Mode", exact: true }).getByRole("button", { name });
	await page.emulateMedia({ colorScheme: "light" });
	await visitPage(page, path);
	const visibility = page.getByRole("slider", { name: "Workspace visibility" });
	const blur = page.getByRole("slider", { name: "Workspace blur" });
	await visibility.press("End");
	assert.equal(await visibility.inputValue(), "100");
	const left = await visibility.boundingBox();
	const right = await blur.boundingBox();
	assert.ok(left.y === right.y || left.x === right.x, "Workspace sliders should line up or stack on a narrow screen");
	await page.route(where, (route) => route.fulfill({ status: 503, json: { error: "Host offline" } }), { times: 1 });
	await mode("System").click();
	const warning = page.getByText("This mode changed here, but the host couldn’t save it. Select it again to retry.");
	await warning.waitFor();
	const scheme = (theme) =>
		page.waitForFunction((value) => document.documentElement.style.colorScheme === value, theme);
	await scheme("light");
	await page.emulateMedia({ colorScheme: "dark" });
	await scheme("dark");
	const saved = page.waitForResponse((r) => r.url() === where && r.ok());
	await mode("System").click();
	await saved;
	await warning.waitFor({ state: "hidden" });
	assert.equal((await server.db.getSettings()).theme, "system");
	await page.route("**/api/preferences", (route) =>
		route.request().method() === "PATCH" ? route.abort() : route.continue(),
	);
	await blur.press("End");
	await page.getByText("Couldn’t sync preferences.").waitFor();
	await page.unroute("**/api/preferences");
	const written = page.waitForResponse(
		(r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH" && r.ok(),
	);
	await visitPage(page);
	await written;
	assert.equal(await blur.inputValue(), "16");
	const name = page.getByLabel("Theme name");
	const longName = "W".repeat(36);
	await name.fill(longName);
	await name.dispatchEvent("keydown", { key: "Enter", isComposing: true });
	await name.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
	assert.ok(await name.evaluate((field) => field === document.activeElement), "Keep the theme name open during input");
	await name.press("Enter");
	assert.ok(
		await page.getByRole("button", { name: `Remove ${longName}` }).evaluate((el) => {
			const bounds = el.getBoundingClientRect();
			return bounds.left >= 0 && bounds.right <= innerWidth && el.scrollWidth <= el.clientWidth;
		}),
		"A custom theme name must fit the screen",
	);
	await name.fill("Slate ink");
	await name.press("Enter");
	const remove = page.getByRole("button", { name: "Remove Slate ink" });
	await remove.waitFor();
	await name.fill("   ");
	await name.press("Enter");
	assert.equal(await name.inputValue(), "Slate ink");
	await remove.click();
	await remove.waitFor({ state: "hidden" });
	await chooseFile(page, "Import theme", {
		name: "blank.json",
		mimeType: "application/json",
		buffer: Buffer.from("{}"),
	});
	await page.getByText(/Choose a small JSON/).waitFor();
	const photo = { name: "photo.png", mimeType: "image/png", buffer: await page.screenshot() };
	await chooseFile(page, "Upload photo", photo);
	const change = page.getByRole("button", { name: "Replace photo" });
	await change.waitFor();
	await chooseFile(page, "Replace photo", { ...photo, name: "blank.txt", mimeType: "text/plain" });
	await page.getByText(/up to 12 MiB/).waitFor();
	await page.getByRole("button", { name: "Gradient", exact: true }).click();
	const button = page.getByRole("button", { name: "Photo", exact: true });
	await button.click();
	assert.equal(await button.getAttribute("aria-pressed"), "true");
	await page.getByRole("button", { name: "Remove photo" }).click();
	await change.waitFor({ state: "hidden" });

	const blocked = await page.context().browser().newPage({ viewport: page.viewportSize() });
	try {
		await blocked.addInitScript(() =>
			Object.defineProperty(window, "indexedDB", {
				get() {
					throw new DOMException("Photo storage unavailable", "SecurityError");
				},
			}),
		);
		await visitPage(blocked, path);
		await blocked.getByRole("switch", { name: "Sync across my devices", checked: true }).click();
		await blocked.getByRole("switch", { name: "Sync across my devices", checked: false }).waitFor();
		await chooseFile(blocked, "Upload photo", photo);
		await blocked.getByText(/Check site storage/).waitFor();
		assert.equal(await blocked.getByRole("button", { name: "Remove photo" }).count(), 0);
		await collectPage(blocked);
	} finally {
		await blocked.close();
	}
}

export async function checkPhotoUpgrade(page, server) {
	const context = await page.context().browser().newContext({ viewport: page.viewportSize() });
	try {
		const seed = await context.newPage();
		await seed.goto(`${server.url}/api/health`);
		await seed.evaluate(async () => {
			const cache = await caches.open("tome-appearance");
			const blob = await new Promise((resolve) => document.createElement("canvas").toBlob(resolve));
			await cache.put("/wallpaper", new Response(blob));
			localStorage.setItem("tome.wallpaper", "Photo");
			localStorage.setItem("tome.theme", "dark");
		});
		const device = await context.newPage();
		device.setDefaultTimeout(5_000);
		await visitPage(device, `${server.url}/settings/appearance`);
		const selected = device.getByRole("button", { name: "Photo", exact: true });
		await device.getByRole("switch", { name: "Sync across my devices", checked: false }).waitFor();
		await device.getByText("Turn on sync to share this photo with your paired devices.").waitFor();
		await selected.waitFor();
		assert.equal(await selected.getAttribute("aria-pressed"), "true");
		assert.equal(
			await seed.evaluate(async () => Boolean(await (await caches.open("tome-appearance")).match("/wallpaper"))),
			false,
		);
		await device.evaluate(() => {
			const match = window.matchMedia.bind(window);
			window.matchMedia = (query) => {
				if (query.includes("prefers-color-scheme")) throw new Error("System appearance unavailable");
				return match(query);
			};
		});
		await device.getByRole("group", { name: "Mode", exact: true }).getByRole("button", { name: "System" }).click();
		await device.getByRole("alert").filter({ hasText: "System appearance unavailable" }).waitFor();
		await clickToReload(device, device.getByRole("button", { name: "Reload tome" }));
		await selected.waitFor();
		assert.equal(await selected.getAttribute("aria-pressed"), "true");
		await device.evaluate(() => {
			const remove = IDBObjectStore.prototype.delete;
			IDBObjectStore.prototype.delete = function (key) {
				const saved = remove.call(this, key);
				this.transaction.abort();
				return saved;
			};
		});
		await device.getByRole("button", { name: "Remove photo" }).click();
		await device.getByText(/Check site storage/).waitFor();
		await visitPage(device);
		await selected.waitFor();
		assert.equal(await selected.getAttribute("aria-pressed"), "true");
		await device.getByRole("button", { name: "Remove photo" }).click();
		await selected.waitFor({ state: "hidden" });
		await visitPage(device);
		await device.getByRole("button", { name: "Upload photo" }).waitFor();
		await collectPage(device);
	} finally {
		await context.close();
	}
}

export async function checkSyncedAppearance(desktop, phone, host) {
	const sync = (page, checked) => page.getByRole("switch", { name: "Sync across my devices", checked });
	const button = (page, name) => page.getByRole("button", { name, exact: true });
	const display = (page, key, value) =>
		page.waitForFunction(([key, value]) => document.documentElement.dataset[key] === value, [key, value]);
	const desktopPath = `${host}/settings/appearance`;
	const phonePath = phone.url();
	await visitPage(desktop, desktopPath);
	await sync(desktop, true).waitFor();
	await sync(phone, true).waitFor();
	await button(desktop, "Nocturne").click();
	await display(phone, "wallpaper", "Nocturne");
	await button(phone, "Still").tap();
	await display(desktop, "motion", "Still");
	const png = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
		"base64",
	);
	await chooseFile(desktop, "Upload photo", { name: "picture.png", mimeType: "image/png", buffer: png });
	await display(phone, "wallpaper", "Photo");
	await button(phone, "Replace photo").waitFor();
	await phone.waitForFunction(() => document.documentElement.hasAttribute("data-photo"));
	await sync(phone, true).tap();
	await sync(phone, false).waitFor();
	await button(phone, "Gradient").tap();
	await display(phone, "wallpaper", "Gradient");
	await button(desktop, "Remove photo").click();
	await button(desktop, "Upload photo").waitFor();
	await display(desktop, "wallpaper", "Plain");
	await visitPage(phone);
	await sync(phone, false).waitFor();
	await display(phone, "wallpaper", "Gradient");
	await sync(phone, false).tap();
	await sync(phone, true).waitFor();
	await display(phone, "wallpaper", "Plain");
	await button(phone, "Upload photo").waitFor();
	assert.equal(phone.url(), phonePath);
	assert.equal(desktop.url(), desktopPath);
	await visitPage(desktop, `${host}/settings/devices`);
	await desktop.getByRole("region", { name: "Machine map" }).waitFor();
}

export async function checkPreferenceRejoin({ page, server }) {
	const sync = (checked) => page.getByRole("switch", { name: "Sync across my devices", checked });
	await visitPage(page, `${server.url}/settings/appearance`);
	await sync(true).click();
	await sync(false).waitFor();
	await page.getByRole("button", { name: "Nocturne", exact: true }).click();
	await page.waitForFunction(() => document.documentElement.dataset.wallpaper === "Nocturne");
	await sync(false).click();
	await sync(true).waitFor();
	await page.waitForFunction(() => document.documentElement.dataset.wallpaper === "Plain");
	await visitPage(page);
	await sync(true).waitFor();
	const reply = await fetch(`${server.url}/api/preferences`, { headers: { "x-tome-token": server.token } });
	assert.deepEqual(
		await reply.json(),
		{ revision: 0, preferences: {}, photoId: null },
		"private changes stayed local",
	);
}

export async function checkPreferenceUpgrade({ page, server, browser }) {
	const path = `${server.url}/settings/appearance`;
	const preferences = `${server.url}/api/preferences`;
	const headers = { "x-tome-token": server.token };
	const read = async () => (await fetch(preferences, { headers })).json();
	const sync = (checked) => page.getByRole("switch", { name: "Sync across my devices", checked });
	await page.goto(`${server.url}/api/health`);
	await page.evaluate(async () => {
		const image = await new Promise((resolve) => document.createElement("canvas").toBlob(resolve));
		// Match the on-disk record used immediately before preference sync.
		const record = { type: image.type, bytes: await image.arrayBuffer() };
		await new Promise((resolve, reject) => {
			const db = indexedDB.open("tome-appearance", 1);
			db.onupgradeneeded = () => db.result.createObjectStore("photos").put(record, "/wallpaper");
			db.onerror = () => reject(db.error);
			db.onsuccess = () => {
				db.result.close();
				resolve();
			};
		});
		localStorage.setItem("tome.wallpaper", "Photo");
		localStorage.setItem(
			"tome.project.view.agent-sample",
			JSON.stringify({ workspace: "local:personal", panel: "files" }),
		);
		localStorage.setItem("tome.shortcuts.v1.newChat", JSON.stringify("Ctrl+Shift+H"));
		localStorage.setItem("tome.palette", JSON.stringify({ name: "Forest", light: "#204020", dark: "#bfeeaf" }));
		localStorage.setItem("tome.chatSize", "Large");
		localStorage.setItem(
			"tome.layout",
			JSON.stringify({ current: { pinned: ["files"], widgets: [], width: 380 }, saved: [] }),
		);
		localStorage.setItem("tome.draft.private", "Unsent");
		localStorage.setItem("tome.uiExtensions.file.personal", "Unpublished");
	});
	await visitPage(page, path);
	await sync(false).waitFor();
	await page.getByRole("button", { name: "Replace photo" }).waitFor();
	assert.equal((await read()).revision, 0);
	await sync(false).click();
	await sync(true).waitFor();
	const shared = await read();
	assert.ok(shared.photoId);
	assert.equal(shared.preferences.wallpaper, "Photo");
	assert.deepEqual(shared.preferences.projects, { "agent-sample": { panel: "files" } });
	assert.equal(shared.preferences.textSize, "Large");
	assert.equal(shared.preferences.palette.name, "Forest");
	assert.equal(shared.preferences.layout.current.width, 380);
	assert.deepEqual(shared.preferences.shortcuts, { newChat: "Ctrl+Shift+H" });
	assert.doesNotMatch(JSON.stringify(shared), /Unsent|Unpublished|local:personal/);
	const peer = await browser.newContext();
	try {
		const remote = await peer.newPage();
		await remote.goto(`${server.url}/api/health`);
		await remote.evaluate(() => {
			localStorage.setItem("tome.project.view.agent-sample", JSON.stringify({ workspace: "local:other" }));
			localStorage.setItem("tome.draft.private", "Still editing");
		});
		await visitPage(remote, path);
		await remote.getByRole("button", { name: "Replace photo" }).waitFor();
		assert.deepEqual(
			await remote.evaluate(() => JSON.parse(localStorage.getItem("tome.project.view.agent-sample"))),
			{ panel: "files", workspace: "local:other" },
		);
		assert.equal(await remote.evaluate(() => localStorage.getItem("tome.draft.private")), "Still editing");
		assert.equal(
			await remote.evaluate(() => localStorage.getItem("tome.shortcuts.v1.newChat")),
			JSON.stringify("Ctrl+Shift+H"),
		);
		await remote.getByRole("button", { name: "Remove photo" }).click();
		await page.getByRole("button", { name: "Upload photo" }).waitFor();
		await sync(true).click();
		await sync(false).waitFor();
		await page.getByRole("button", { name: "Upload photo" }).waitFor({ timeout: 2500 });
		const original = await page.evaluate(() => document.documentElement.style.colorScheme);
		await remote
			.getByRole("group", { name: "Mode", exact: true })
			.getByRole("button", { name: original === "dark" ? "Light" : "Dark", exact: true })
			.click();
		await remote.waitForFunction((value) => document.documentElement.style.colorScheme !== value, original);
		await visitPage(page);
		await sync(false).waitFor();
		assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), original);
		await sync(false).click();
		await sync(true).waitFor();
		await page.waitForFunction((value) => document.documentElement.style.colorScheme !== value, original);
		const reply = await fetch(preferences, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ changes: { language: "fr" } }),
		});
		assert.ok(reply.ok);
		for (const target of [page, remote]) await target.waitForFunction(() => document.documentElement.lang === "fr");
		await collectPage(remote);
	} finally {
		await peer.close();
	}
}
