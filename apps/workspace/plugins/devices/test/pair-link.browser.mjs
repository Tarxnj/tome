import assert from "node:assert/strict";
import { visitPage, collectPage } from "../../../test/browser/browser-host.mjs";

export async function checkDeviceLink(browser, desktop, origin) {
	const button = (name) => desktop.getByRole("button", { name, exact: true });
	const device = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 812 } });
	device.setDefaultTimeout(10000);
	const clipboard = await desktop.evaluate(() => {
		if (Object.hasOwn(navigator, "clipboard")) return false;
		let value;
		let allowed = false;
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				async writeText(text) {
					if (!allowed) {
						allowed = true;
						throw new DOMException("Copy unavailable", "NotAllowedError");
					}
					value = text;
				},
				async readText() {
					return value;
				},
			},
		});
		return true;
	});
	try {
		assert.equal(clipboard, true);
		const menu = desktop.getByText("Use a one-time link", { exact: true });
		await menu.click();
		await button("Create link").click();
		await button("Copy link").click();
		const fallback = desktop.getByRole("textbox", { name: "Copy link", exact: true });
		await fallback.focus();
		assert.ok(
			await fallback.evaluate(
				(input) =>
					input.readOnly &&
					input.selectionStart === 0 &&
					input.selectionEnd === input.value.length &&
					input.value.includes("/pair-device#"),
			),
		);
		await button("Cancel link").click();
		await fallback.waitFor({ state: "hidden" });
		await button("Get pairing code").waitFor();
		if (!(await button("Create link").isVisible())) await menu.click();
		await button("Create link").click();
		await button("Copy link").click();
		const link = await desktop.evaluate(() => navigator.clipboard.readText());
		const parsed = new URL(link);
		assert.equal(parsed.origin, origin);
		assert.equal(parsed.pathname, "/pair-device");
		assert.equal(parsed.search, "");
		assert.equal(parsed.hash.length, 44);
		await visitPage(device, link);
		const pair = device.getByRole("button", { name: "Pair this device" });
		await pair.waitFor();
		assert.equal(new URL(device.url()).hash, "");
		assert.equal(
			await device.evaluate((secret) => document.documentElement.outerHTML.includes(secret), parsed.hash.slice(1)),
			false,
		);
		await button("Cancel link").waitFor();
		await device.getByLabel("Device name").fill("Reader");
		const loaded = device.waitForResponse((r) => r.url() === `${origin}/api/bootstrap` && r.status() === 200);
		await pair.click();
		await loaded;
		await button("Get pairing code").waitFor();
		const out = await device.request.delete(`${origin}/api/device-session`, { headers: { origin } });
		assert.equal(out.status(), 200);
		await visitPage(device, link);
		await pair.click();
		await device
			.getByRole("alert")
			.filter({ hasText: /already used/ })
			.waitFor();
		await collectPage(device);
	} finally {
		if (clipboard) await desktop.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
		await device.close();
	}
}
