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
