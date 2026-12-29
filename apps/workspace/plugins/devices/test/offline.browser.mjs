import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkOfflinePhone(page, paired) {
	const context = page.context();
	await page.waitForFunction(async () => {
		if (!navigator.serviceWorker.controller) return false;
		const cache = (await caches.keys()).find((name) => name.startsWith("tome-phone-shell-"));
		return cache && (await (await caches.open(cache)).keys()).length >= 4;
	});
	const paths = await page.evaluate(async () => {
		const caches = await window.caches.keys();
		const owned = caches.filter((name) => name.startsWith("tome-phone-shell-"));
		const endpoints = [];
		for (const name of owned) {
			const cache = await window.caches.open(name);
			for (const request of await cache.keys()) endpoints.push(new URL(request.url).pathname);
		}
		return endpoints.sort();
	});
	assert.deepEqual(paths, ["/offline.css", "/offline.html", "/offline.js", "/tome-icon.png"]);
	const original = page.url();
	await context.setOffline(true);
	try {
		await visitPage(page);
		await page.getByRole("heading", { name: "You’re offline" }).waitFor({ timeout: 5000 });
		assert.equal(page.url(), original);
		assert.equal(await page.locator("meta[name=tome-device],meta[name=tome-token]").count(), 0);
		assert.doesNotMatch(await page.locator("body").innerText(), /approved brief|Meeting confirmed|Pairing code/);
		assert.ok(await page.evaluate(() => Array.from(document.images).every((img) => img.naturalWidth > 0)));
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText(/host is still unavailable/).waitFor();
		if (paired) {
			const choice = await page.evaluate(() => localStorage.getItem("tome.language"));
			try {
				await page.evaluate(() => localStorage.setItem("tome.language", "ar"));
				await visitPage(page);
				await page.getByRole("button", { name: "إعادة المحاولة" }).waitFor();
				assert.equal(await page.locator("html").getAttribute("lang"), "ar");
				assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
				assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
			} finally {
				await page.evaluate((saved) => {
					if (saved === null) localStorage.removeItem("tome.language");
					else localStorage.setItem("tome.language", saved);
				}, choice);
			}
		}
	} finally {
		await context.setOffline(false);
	}
	if (paired) await page.locator('meta[name="tome-device"]').waitFor({ state: "attached" });
	else await page.getByLabel("Pairing code").waitFor();
	assert.equal(page.url(), original);
	console.log("Disconnected startup and reconnection passed", paired ? "paired" : "unpaired");
}
