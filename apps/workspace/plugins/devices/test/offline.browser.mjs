import assert from "node:assert/strict";
import { visitPage, waitForResult } from "../../../test/browser/browser-host.mjs";

export async function checkOfflinePhone(page, paired) {
	const context = page.context();
	const expected = ["/offline.css", "/offline.html", "/offline.js", "/tome-icon.png"];
	// Await each cache read. A promise itself satisfies the browser's synchronous polling check.
	const paths = await waitForResult("the activated phone worker and its offline files", () =>
		page.evaluate(async (count) => {
			const worker = navigator.serviceWorker.controller;
			if (worker?.state !== "activated") return;
			const active = await navigator.serviceWorker.getRegistration();
			if (active?.active !== worker || active.installing || active.waiting) return;
			const endpoints = [];
			for (const name of await caches.keys()) {
				if (!name.startsWith("tome-phone-shell-")) continue;
				const cache = await caches.open(name);
				for (const request of await cache.keys()) {
					const response = await cache.match(request);
					if (response?.headers.get("x-tome-offline") !== "1") throw new Error("Unexpected private cache entry");
					endpoints.push(new URL(request.url).pathname);
				}
			}
			if (endpoints.length >= count) return endpoints.sort();
		}, expected.length),
	);
	assert.deepEqual(paths, expected);
	const original = page.url();
	const radio = (name) => page.getByRole("radio", { name, exact: true });
	await context.setOffline(true);
	try {
		await visitPage(page);
		await page.getByRole("heading", { name: "You’re offline" }).waitFor({ timeout: 5000 });
		assert.equal(page.url(), original);
		assert.equal(await page.locator("meta[name=tome-device],meta[name=tome-token]").count(), 0);
		assert.doesNotMatch(await page.locator("body").innerText(), /approved brief|Meeting confirmed|Pairing code/);
		assert.ok(await page.evaluate(() => Array.from(document.images).every((img) => img.naturalWidth > 0)));
		await page.getByRole("navigation", { name: "Open when connected" }).waitFor();
		await radio("Files").tap();
		assert.equal(await radio("Files").isChecked(), true);
		await radio("Files").press("ArrowLeft");
		assert.equal(await radio("Activity").isChecked(), true);
		assert.equal(page.url(), original);
		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText(/host is still unavailable/).waitFor();
		if (paired) {
			const choice = await page.evaluate(() => localStorage.getItem("tome.language"));
			try {
				await page.evaluate(() => localStorage.setItem("tome.language", "ar"));
				await visitPage(page);
				await page.getByRole("button", { name: "إعادة المحاولة" }).waitFor();
				assert.equal(await radio("هذه الصفحة").isChecked(), true);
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
	} catch (error) {
		await context.setOffline(false);
		throw error;
	}
	const checks = [];
	const record = (request) => {
		const path = new URL(request.url()).pathname;
		if (request.isNavigationRequest() || path === "/api/device-session" || request.method() !== "GET")
			checks.push([request.method(), path]);
	};
	page.on("request", record);
	try {
		await context.setOffline(false);
		if (paired) await page.locator('meta[name="tome-device"]').waitFor({ state: "attached" });
		else await page.getByLabel("Pairing code").waitFor();
		assert.equal(page.url(), original);
		assert.deepEqual(checks, [
			["HEAD", "/api/device-session"],
			["GET", new URL(original).pathname],
		]);
	} finally {
		page.off("request", record);
	}
	console.log("Disconnected startup and reconnection passed", paired ? "paired" : "unpaired");
}
